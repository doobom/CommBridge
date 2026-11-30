// 运行错误 / 崩溃日志的纯函数层：主进程、渲染端共用，便于单测。
// 不依赖 Electron / DOM，也不直接写文件——落盘统一由 electron/appLog.ts 负责。

import type { AppLogEntry, AppLogLevel, AppLogSource } from '../types';

export const LOG_RETAINED_DAYS = 14;
export const LOG_MAX_FILE_BYTES = 5 * 1024 * 1024;
export const LOG_MAX_ENTRIES = 2000; // 抽屉一次最多回看
export const LOG_MAX_FILES = 60; // 目录内分片上限，防止异常刷屏撑爆磁盘

const LEVELS: AppLogLevel[] = ['crash', 'error', 'warn'];
const SOURCES: AppLogSource[] = ['main', 'renderer', 'connection', 'ipc', 'config', 'system'];

/** 已隐藏标记（中文作为日志内文本，不参与界面 i18n——日志是给工程师看的留档） */
export const REDACTED = '[已脱敏]';

/**
 * 脱敏：绝不把收发报文内容、证书/私钥路径、MQTT 密码等写进日志。
 * 这里做保守的「模式替换 + 长度截断」，宁可多隐藏也不冒险留原文。
 */
export function sanitizeLogText(input: unknown, maxLen = 1200): string {
  let s: string;
  if (typeof input === 'string') s = input;
  else if (input instanceof Error) s = `${input.name}: ${input.message}`;
  else if (input === null || input === undefined) s = '';
  else {
    try { s = JSON.stringify(input); } catch { s = String(input); }
  }
  if (!s) return '';

  // 1) URL 中的 user:password@（mqtt://user:pwd@host、ws://...）
  s = s.replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi, `$1${REDACTED}@`);
  // 2) password / secret / token / key 之类的键值（含 JSON 的 "password":"..."、查询串与 key=value）
  //    - 允许 client_secret / mqtt_password 这类带前缀的键名；
  //    - 键值之间可选引号，用来吃掉 JSON key 后的收尾引号，避免漏掉序列化后的配置对象。
  s = s.replace(/\b([a-z0-9_-]*(?:password|passwd|pwd|secret|token|api[_-]?key|private[_-]?key|client[_-]?key))\b(["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;&}\]]+)/gi, `$1$2${REDACTED}`);
  // 3) 证书 / 私钥文件路径（PEM / CRT / KEY / PFX / P12），保留文件名但隐藏目录
  s = s.replace(/([A-Za-z]:\\|\/|\.{1,2}[\\/])[^\s"'<>|]*[\\/][^\s"'<>|]*\.(pem|crt|cer|key|pfx|p12|ca-bundle)\b/gi, REDACTED);
  // 4) 连续 HEX 报文（AA 55 01 ... 或 \xAA\x55\x01）——长串字节视为报文内容
  s = s.replace(/(?:\b[0-9A-Fa-f]{2}[ \t]+){7,}[0-9A-Fa-f]{2}\b/g, REDACTED);
  s = s.replace(/(?:\\x[0-9A-Fa-f]{2}){6,}/g, REDACTED);
  // 5) 长 base64 串（跨 IPC 的报文本体）
  s = s.replace(/\b[A-Za-z0-9+/]{64,}={0,2}\b/g, REDACTED);
  // 6) 控制字符 / 换行归一，保证 JSONL 单行
  s = s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s{3,}/g, '  ');
  // 7) 长度截断，避免单条日志过大
  return s.length > maxLen ? `${s.slice(0, maxLen)}…` : s;
}

/** 把任意来源的字段规整成合法 AppLogEntry（主进程收到 IPC 上报时必须调用） */
export function normalizeLogEntry(raw: Partial<AppLogEntry> | null | undefined, fallbackTs = Date.now()): AppLogEntry {
  const level: AppLogLevel = LEVELS.includes(raw?.level as AppLogLevel) ? (raw!.level as AppLogLevel) : 'error';
  const source: AppLogSource = SOURCES.includes(raw?.source as AppLogSource) ? (raw!.source as AppLogSource) : 'renderer';
  const ts = typeof raw?.ts === 'number' && Number.isFinite(raw.ts) && raw.ts > 0 ? raw.ts : fallbackTs;
  const message = sanitizeLogText(raw?.message, 1200) || '(空错误信息)';
  const stack = raw?.stack ? sanitizeLogText(raw.stack, 4000) : undefined;
  const sessionId = typeof raw?.sessionId === 'string' ? sanitizeLogText(raw.sessionId, 64) : undefined;
  const context = raw?.context ? sanitizeLogText(raw.context, 400) : undefined;
  const id = typeof raw?.id === 'string' && raw.id ? sanitizeLogText(raw.id, 64) : makeLogId(ts);
  return { id, ts, level, source, message, ...(stack ? { stack } : {}), ...(sessionId ? { sessionId } : {}), ...(context ? { context } : {}) };
}

let seq = 0;
/** 同一毫秒内也能保持稳定的唯一 ID */
export function makeLogId(ts = Date.now()): string {
  seq = (seq + 1) % 0xffff;
  return `${ts.toString(36)}-${seq.toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/** 追加记录：返回可直接 appendFileSync 的 JSONL 单行 */
export function toJsonl(entry: AppLogEntry): string {
  return `${JSON.stringify(entry)}\n`;
}

/** 解析 JSONL；坏行返回 null，不让一条损坏记录拖垮整个读取 */
export function fromJsonl(line: string): AppLogEntry | null {
  const t = line.trim();
  if (!t) return null;
  try {
    const o = JSON.parse(t);
    if (!o || typeof o !== 'object' || typeof o.message !== 'string') return null;
    return normalizeLogEntry(o as Partial<AppLogEntry>, typeof o.ts === 'number' ? o.ts : undefined);
  } catch {
    return null;
  }
}

/** 按本地日期命名：commbridge-2026-11-19.log，同一天超限则用 .1 / .2 分片 */
export function logFileName(ts: number, shard = 0): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  const day = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  return shard === 0 ? `commbridge-${day}.log` : `commbridge-${day}.${shard}.log`;
}

/** 从文件名解析出该分片对应的本地零点时间戳；非本应用日志返回 null */
export function parseLogFileDay(name: string): number | null {
  const m = /^commbridge-(\d{4})-(\d{2})-(\d{2})(?:\.\d+)?\.log$/.exec(name);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const t = new Date(y, mo - 1, d, 0, 0, 0, 0).getTime();
  return Number.isFinite(t) ? t : null;
}

/** 是否属于本应用的日志文件 */
export function isAppLogFile(name: string): boolean {
  return parseLogFileDay(name) !== null;
}

/** 判断某文件是否超出保留期（本地零点比较，保留含当天的 retainedDays 天） */
export function isExpiredLog(name: string, now: number, retainedDays = LOG_RETAINED_DAYS): boolean {
  const day = parseLogFileDay(name);
  if (day === null) return false; // 不碰陌生文件
  const nowDay = new Date(now);
  const today = new Date(nowDay.getFullYear(), nowDay.getMonth(), nowDay.getDate(), 0, 0, 0, 0).getTime();
  const ageDays = Math.floor((today - day) / 86400000);
  return ageDays >= retainedDays;
}

/**
 * 计算旋转后的目标文件名：同一天分片，超过 LOG_MAX_FILE_BYTES 就换下一个序号。
 * files 传入目录中已存在的文件名与大小。
 */
export function nextLogFileName(
  ts: number,
  files: { name: string; size: number }[],
  maxBytes = LOG_MAX_FILE_BYTES,
): string {
  let shard = 0;
  const base = logFileName(ts);
  // 已有分片中找序号最大的，并检查其大小
  const ours = files
    .filter((f) => isAppLogFile(f.name) && f.name.startsWith(base.replace(/\.log$/, '')))
    .map((f) => {
      const m = /\.(\d+)\.log$/.exec(f.name);
      return { shard: m ? Number(m[1]) : 0, size: f.size };
    })
    .sort((a, b) => b.shard - a.shard);
  if (ours.length) {
    const latest = ours[0];
    if (latest.size >= maxBytes) shard = latest.shard + 1;
    else shard = latest.shard;
  }
  return logFileName(ts, shard);
}

/** 抽屉筛选：级别 + 关键词（消息 / 堆栈 / 上下文 / 来源） */
export function filterLogEntries(
  entries: AppLogEntry[],
  level: AppLogLevel | 'all',
  query: string,
): AppLogEntry[] {
  const q = query.trim().toLowerCase();
  return entries.filter((e) => {
    if (level !== 'all' && e.level !== level) return false;
    if (!q) return true;
    return `${e.message} ${e.stack || ''} ${e.context || ''} ${e.source} ${e.sessionId || ''}`.toLowerCase().includes(q);
  });
}

/** 导出用纯文本（带时间、级别、来源、堆栈），与 JSONL 内容一一对应 */
export function formatLogText(entries: AppLogEntry[]): string {
  const ts = (n: number) => {
    const d = new Date(n);
    const p = (x: number, l = 2) => String(x).padStart(l, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
  };
  const lines = [
    'CommBridge 运行错误 / 崩溃日志',
    `导出时间：${ts(Date.now())}    共 ${entries.length} 条`,
    '说明：报文内容、密码、证书与私钥路径均已脱敏。',
    '='.repeat(72),
  ];
  for (const e of entries) {
    lines.push(`[${ts(e.ts)}] [${e.level.toUpperCase()}] [${e.source}] ${e.message}`);
    if (e.sessionId) lines.push(`  会话: ${e.sessionId}`);
    if (e.context) lines.push(`  上下文: ${e.context}`);
    if (e.stack) lines.push(`  堆栈:\n${e.stack.split('\n').map((l) => `    ${l}`).join('\n')}`);
  }
  return `${lines.join('\n')}\n`;
}

