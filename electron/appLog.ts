// 运行错误 / 崩溃日志：主进程集中写盘。
// 设计要点：
//  1) 同步 appendFileSync 落盘 —— 进程崩溃前不依赖任何异步 flush，最后一条错误也不会丢。
//  2) 渲染端只上报、不写文件；渲染进程崩溃时上报通道失效，但主进程侧仍能独立记录。
//  3) 日志与配置同目录（可执行文件所在目录 logs/）；只读安装目录自动回退 userData。
//  4) 全部文本经 sanitizeLogText 脱敏，绝不写报文内容 / 密码 / 证书私钥路径。
import { app, crashReporter, dialog, ipcMain, shell } from 'electron';
import type { BrowserWindow } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { AppLogEntry, AppLogSnapshot, CrashNotice } from '../src/types';
import { tr } from '../src/i18n/strings';
import {
  LOG_MAX_ENTRIES,
  LOG_MAX_FILES,
  LOG_RETAINED_DAYS,
  isAppLogFile,
  isExpiredLog,
  makeLogId,
  nextLogFileName,
  normalizeLogEntry,
  toJsonl,
  fromJsonl,
} from '../src/utils/appLog';

// portable 单文件版会把真实 exe 所在目录放进 PORTABLE_EXECUTABLE_DIR，
// 而 process.execPath 指向每次启动都重建的临时解压目录 —— 日志不能写那儿，否则退出即丢。
function candidateDirs(): string[] {
  const dirs: string[] = [];
  const portableDir = process.env.PORTABLE_EXECUTABLE_DIR;
  if (portableDir) dirs.push(path.join(portableDir, 'logs'));
  dirs.push(path.join(path.dirname(process.execPath), 'logs'));
  try { dirs.push(path.join(app.getPath('userData'), 'logs')); } catch { /* app 尚未 ready */ }
  return dirs;
}

let logDir = '';
let crashDumpDir = '';
let getWin: () => BrowserWindow | null = () => null;
let pending: AppLogEntry[] = []; // 目录就绪前的缓冲（尽早注册的异常钩子会先用到）
let crashNotice: CrashNotice | null = null;
let appendCount = 0;
let sessionStartedAt = Date.now();

const SESSION_MARKER = '.session';
const FATAL_MARKER = '.fatal';
const WRITE_PROBE = '.write-test';

const markerPath = (name: string) => path.join(logDir, name);

/** 挑选一个真实可写的目录（写探针文件而不是只看权限位，Windows 上更可靠） */
function resolveLogDir(): string {
  let lastErr = '';
  for (const dir of candidateDirs()) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const probe = path.join(dir, WRITE_PROBE);
      fs.appendFileSync(probe, 'ok', 'utf8');
      fs.unlinkSync(probe);
      return dir;
    } catch (e: any) {
      lastErr = e?.message || String(e);
    }
  }
  // 极端情况：全部不可写，退回 OS 临时目录，至少不因日志把应用拖崩
  try {
    const fallback = path.join(app.getPath('temp'), 'commbridge-logs');
    fs.mkdirSync(fallback, { recursive: true });
    return fallback;
  } catch {
    console.error('[appLog] no writable log dir:', lastErr);
    return '';
  }
}

function readMarker(name: string): any | null {
  try {
    const raw = fs.readFileSync(markerPath(name), 'utf8');
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function writeMarker(name: string, data: unknown) {
  try { fs.writeFileSync(markerPath(name), JSON.stringify(data), 'utf8'); } catch { /* ignore */ }
}

function removeMarker(name: string) {
  try { fs.unlinkSync(markerPath(name)); } catch { /* ignore */ }
}

/** 启动时检查遗留标记：任一存在即说明上次没有干净退出 */
function detectCrashNotice() {
  const session = readMarker(SESSION_MARKER);
  const fatal = readMarker(FATAL_MARKER);
  if (!session && !fatal) return;
  const info = fatal || session;
  crashNotice = {
    ts: typeof info?.ts === 'number' ? info.ts : Date.now(),
    pid: typeof info?.pid === 'number' ? info.pid : undefined,
    version: typeof info?.version === 'string' ? info.version : undefined,
    reason: fatal
      ? '上次运行发生了未捕获异常（已记录到日志）'
      : '上次运行未正常退出（进程被强制结束或崩溃）',
    detail: fatal ? '查看日志可定位当时的错误与堆栈' : '若当时有 minidump，可在崩溃转储目录中找到',
  };
  removeMarker(FATAL_MARKER);
  appendRaw({
    ts: Date.now(), level: 'crash', source: 'system',
    message: tr(crashNotice.reason),
    context: tr('上次会话启动于 {ts}', { ts: new Date(crashNotice.ts).toLocaleString() }),
  });
}

/** 清理超出保留期的分片，并限制总文件数 */
function pruneLogs(now = Date.now()) {
  if (!logDir) return;
  try {
    const names = fs.readdirSync(logDir).filter(isAppLogFile);
    for (const name of names) {
      if (isExpiredLog(name, now, LOG_RETAINED_DAYS)) {
        try { fs.unlinkSync(path.join(logDir, name)); } catch { /* ignore */ }
      }
    }
    const left = fs.readdirSync(logDir).filter(isAppLogFile).sort();
    if (left.length > LOG_MAX_FILES) {
      for (const name of left.slice(0, left.length - LOG_MAX_FILES)) {
        try { fs.unlinkSync(path.join(logDir, name)); } catch { /* ignore */ }
      }
    }
    // 顺手清掉可能残留的写探针
    try { fs.unlinkSync(path.join(logDir, WRITE_PROBE)); } catch { /* ignore */ }
  } catch { /* ignore */ }
}

// ── 限流：短时间重复报错（例如串口每 2s 重试）不能把磁盘刷爆 ──────────
const recent = new Map<string, { ts: number; suppressed: number }>();
const DEDUPE_MS = 2000;
function dedupe(entry: AppLogEntry): AppLogEntry | null {
  const key = `${entry.level}|${entry.source}|${entry.message.slice(0, 140)}`;
  const now = Date.now();
  const prev = recent.get(key);
  if (prev && now - prev.ts < DEDUPE_MS) {
    prev.suppressed++;
    return null; // 丢弃，但累计次数，下一条允许写入时带出来
  }
  const suppressed = prev?.suppressed || 0;
  recent.set(key, { ts: now, suppressed: 0 });
  if (recent.size > 300) {
    for (const [k, v] of recent) if (now - v.ts > DEDUPE_MS * 5) recent.delete(k);
  }
  if (suppressed > 0) {
    return { ...entry, context: [entry.context, tr('同类错误另有 {n} 条已合并', { n: suppressed })].filter(Boolean).join(' · ') };
  }
  return entry;
}

/** 核心写盘：同步、单行 JSONL、自动分片，失败静默降级（日志不能反过来拖垮应用） */
function appendRaw(raw: Partial<AppLogEntry>) {
  const entry = normalizeLogEntry({ ...raw, id: makeLogId() });
  const out = dedupe(entry);
  if (!out) return;
  if (!logDir) {
    pending.push(out);
    if (pending.length > 500) pending.shift();
    return;
  }
  try {
    let files: { name: string; size: number }[] = [];
    try {
      files = fs.readdirSync(logDir)
        .filter(isAppLogFile)
        .map((name) => ({ name, size: fs.statSync(path.join(logDir, name)).size }));
    } catch { /* 目录被删时按空处理 */ }
    const target = path.join(logDir, nextLogFileName(out.ts, files));
    fs.appendFileSync(target, toJsonl(out), 'utf8');
    appendCount++;
    // 每追加 50 条顺带做一次清理，避免长期运行累积旧分片
    if (appendCount % 50 === 0) pruneLogs(out.ts);
  } catch {
    // 写盘失败（磁盘满 / 权限变化）：尝试切到 userData 再写一次
    try {
      const fallback = path.join(app.getPath('userData'), 'logs');
      fs.mkdirSync(fallback, { recursive: true });
      const target = path.join(fallback, nextLogFileName(out.ts, []));
      fs.appendFileSync(target, toJsonl(out), 'utf8');
    } catch { /* 最终降级：放弃这一条，不影响主流程 */ }
  }
  // 实时广播给日志抽屉（渲染进程可能已崩溃，send 必须容错）
  try { getWin()?.webContents.send('app-log', out); } catch { /* ignore */ }
}

/** 供主进程其它模块记录错误（连接层、配置读写等） */
export function logError(
  level: AppLogEntry['level'],
  source: AppLogEntry['source'],
  message: string,
  extra?: { stack?: string; sessionId?: string; context?: string },
) {
  appendRaw({ ts: Date.now(), level, source, message, ...(extra || {}) });
}

/** 注册全局崩溃捕获。必须在 app.whenReady 之前调用，crashReporter 才不会漏掉早期崩溃。 */
export function startCrashCapture() {
  // 目录尽早确定：若启动阶段就崩溃，fatal 标记与错误记录也要能落盘
  logDir = resolveLogDir();
  try {
    crashReporter.start({
      productName: 'CommBridge',
      submitURL: '', // uploadToServer=false 时不需要提交地址
      uploadToServer: false, // 仅本地生成 minidump，绝不外传
      compress: true,
      globalExtra: { version: app.getVersion() },
    });
  } catch { /* 某些平台/沙箱下不可用，不影响其余捕获 */ }
  try { crashDumpDir = app.getPath('crashDumps'); } catch { crashDumpDir = ''; }

  process.on('uncaughtException', (err) => {
    writeFatalMarker();
    appendRaw({
      ts: Date.now(), level: 'crash', source: 'main',
      message: tr('主进程未捕获异常：{msg}', { msg: err?.message || String(err) }),
      stack: err?.stack,
    });
    // 保留 fatal 标记供下次启动提示；不主动退出，避免丢失用户正在进行的工作。
    console.error('[CommBridge] uncaughtException:', err);
  });

  process.on('unhandledRejection', (reason: any) => {
    appendRaw({
      ts: Date.now(), level: 'error', source: 'main',
      message: tr('主进程未处理的 Promise 拒绝：{msg}', { msg: reason?.message || String(reason) }),
      stack: reason?.stack,
    });
  });

  app.on('render-process-gone', (_e, _wc, details: any) => {
    if (details?.reason === 'clean-exit') return; // 正常关闭窗口不算崩溃
    const reason = details?.reason || 'unknown';
    if (reason === 'killed' || reason === 'crashed' || reason === 'oom') writeFatalMarker();
    appendRaw({
      ts: Date.now(), level: 'crash', source: 'system',
      message: tr('渲染进程异常退出：{reason}', { reason }),
      context: details?.exitCode !== undefined ? tr('退出码 {code}', { code: details.exitCode }) : undefined,
    });
  });

  app.on('child-process-gone', (_e, details: any) => {
    if (details?.reason === 'clean-exit') return;
    appendRaw({
      ts: Date.now(), level: 'warn', source: 'system',
      message: tr('子进程退出：{type} · {reason}', { type: details?.type || 'unknown', reason: details?.reason || 'unknown' }),
    });
  });
}

function writeFatalMarker() {
  if (!logDir) return;
  writeMarker(FATAL_MARKER, { ts: sessionStartedAt, pid: process.pid, version: app.getVersion() });
}

/** 完成目录初始化、遗留标记检测、IPC 注册与正常退出标记清理。在 app.whenReady 后调用。 */
export function initAppLog(getWindow: () => BrowserWindow | null) {
  getWin = getWindow;
  if (!logDir) logDir = resolveLogDir();
  if (!crashDumpDir) {
    try { crashDumpDir = app.getPath('crashDumps'); } catch { crashDumpDir = ''; }
  }
  detectCrashNotice();
  pruneLogs(sessionStartedAt);
  writeMarker(SESSION_MARKER, { ts: sessionStartedAt, pid: process.pid, version: app.getVersion() });

  const buffered = pending;
  pending = [];
  for (const e of buffered) appendRaw(e);

  // 干净退出时删除会话标记；被强杀 / 原生崩溃时标记会残留，下次启动给出提示
  app.on('before-quit', () => removeMarker(SESSION_MARKER));
  app.on('will-quit', () => removeMarker(SESSION_MARKER));

  registerIpc();
  logError('warn', 'system', tr('应用启动 · 版本 {version}', { version: app.getVersion() }), {
    context: tr('日志目录：{dir}', { dir: logDir || '(不可用)' }),
  });
}

function listFiles(): { name: string; size: number; mtime: number }[] {
  if (!logDir) return [];
  try {
    return fs.readdirSync(logDir)
      .filter(isAppLogFile)
      .map((name) => {
        const st = fs.statSync(path.join(logDir, name));
        return { name, size: st.size, mtime: st.mtimeMs };
      })
      .sort((a, b) => b.name.localeCompare(a.name)); // 新日期在前
  } catch { return []; }
}

function buildSnapshot(): AppLogSnapshot {
  const files = listFiles();
  const entries: AppLogEntry[] = [];
  // 从最新文件往前读；分片过大时只读尾部，避免一次读入几十 MB
  for (const f of files) {
    if (entries.length >= LOG_MAX_ENTRIES) break;
    try {
      const full = path.join(logDir, f.name);
      const MAX_READ = 2 * 1024 * 1024;
      let text: string;
      if (f.size > MAX_READ) {
        const fd = fs.openSync(full, 'r');
        const buf = Buffer.alloc(MAX_READ);
        fs.readSync(fd, buf, 0, MAX_READ, f.size - MAX_READ);
        fs.closeSync(fd);
        const firstNl = buf.indexOf(0x0a);
        text = buf.subarray(firstNl >= 0 ? firstNl + 1 : 0).toString('utf8');
      } else {
        text = fs.readFileSync(full, 'utf8');
      }
      const parsed = text.split(/\r?\n/).map(fromJsonl).filter((x): x is AppLogEntry => !!x);
      entries.push(...parsed);
    } catch { /* 单个文件读失败跳过 */ }
  }
  entries.sort((a, b) => b.ts - a.ts);
  return {
    entries: entries.slice(0, LOG_MAX_ENTRIES),
    files,
    dir: logDir,
    crashDumps: crashDumpDir,
    totalBytes: files.reduce((n, f) => n + f.size, 0),
    retainedDays: LOG_RETAINED_DAYS,
    maxFileBytes: 5 * 1024 * 1024,
  };
}

function registerIpc() {
  // 渲染端上报用 send（单向），避免错误路径上再等一个可能永远不 resolve 的 Promise
  ipcMain.on('app-log-append', (_e, raw: Partial<AppLogEntry>) => {
    if (!raw || typeof raw !== 'object') return;
    appendRaw({ ...raw, source: 'renderer', ts: Date.now() });
  });

  ipcMain.handle('app-log-list', async (): Promise<AppLogSnapshot> => buildSnapshot());

  ipcMain.handle('app-log-clear', async () => {
    if (!logDir) return { ok: false, message: tr('日志目录不可用') };
    try {
      for (const name of fs.readdirSync(logDir).filter(isAppLogFile)) {
        try { fs.unlinkSync(path.join(logDir, name)); } catch { /* ignore */ }
      }
      recent.clear();
      return { ok: true };
    } catch (e: any) {
      return { ok: false, message: e?.message || String(e) };
    }
  });

  ipcMain.handle('app-log-open-dir', async () => {
    if (logDir) await shell.openPath(logDir);
    else if (crashDumpDir) await shell.openPath(crashDumpDir);
  });

  ipcMain.handle('app-log-take-crash-notice', async (): Promise<CrashNotice | null> => {
    // 幂等读取而非「取走即清空」：React StrictMode 下启动 effect 会执行两次，
    // 若第一次消费、第二次返回 null，会反过来把刚显示的提示清掉。
    // 提示的隐藏完全交给渲染端 dismiss 负责；主进程侧只在下次启动时重新计算。
    return crashNotice;
  });

  // 配置读写失败也纳入日志（渲染端只能通过返回值判断，主进程这里补一条留档）
  ipcMain.handle('app-log-export', async (_e, b64: string, defaultName: string) => {
    const w = getWin();
    if (!w) return { ok: false };
    const { canceled, filePath } = await dialog.showSaveDialog(w, {
      defaultPath: defaultName,
      filters: [
        { name: tr('日志文件'), extensions: ['log', 'txt'] },
        { name: tr('全部文件'), extensions: ['*'] },
      ],
    });
    if (canceled || !filePath) return { ok: false };
    try {
      fs.writeFileSync(filePath, Buffer.from(b64, 'base64'));
      return { ok: true, path: filePath };
    } catch (e: any) {
      return { ok: false, message: e?.message || String(e) };
    }
  });
}

/** 供 main.ts 在配置保存失败时记录（不接收配置内容本身，避免泄露密码） */
export function logConfigFailure(operation: 'load' | 'save', message: string) {
  logError('warn', 'config', tr('配置{op}失败：{msg}', {
    op: operation === 'load' ? tr('读取') : tr('保存'),
    msg: message,
  }));
}

/** 「关于」栏目读取当前生效的日志目录；目录尚未选定时按同一套规则解析并缓存，保证与实际写盘位置一致。 */
export function getLogDir(): string {
  if (!logDir) logDir = resolveLogDir();
  return logDir;
}
