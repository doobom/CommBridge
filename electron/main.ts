import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, shell } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { ConnectionManager } from './connections';
import { VirtualPortBridge } from './virtualPortBridge';
import { getLogDir, initAppLog, logConfigFailure, logError, startCrashCapture } from './appLog';
import type { AppInfo, DataEvent, ErrorEvent, Locale, PersistedConfig, Session, StatusEvent, VirtualPortRule, VspSignals } from '../src/types';
import { setGlobalLang, tr } from '../src/i18n/strings';

// 崩溃捕获必须尽早注册（crashReporter 与 process 级钩子），否则漏掉启动期崩溃
startCrashCapture();

// 配置文件保存在“可执行文件同目录”（打包后为 exe 所在目录；便于携带 / 免安装）
const CONFIG_PATH = path.join(path.dirname(process.execPath), 'commbridge.config.json');

let win: BrowserWindow | null = null;

const manager = new ConnectionManager({
  onData: (e: DataEvent) => win?.webContents.send('data', e),
  onStatus: (e: StatusEvent) => {
    win?.webContents.send('status', e);
    if (e.status === 'error') {
      logError('error', 'connection', tr('会话连接异常：{msg}', { msg: e.text }), { sessionId: e.sessionId });
    }
  },
  onError: (e: ErrorEvent) => {
    win?.webContents.send('error', e);
    logError('error', 'connection', tr('连接错误：{msg}', { msg: e.message }), { sessionId: e.sessionId });
  },
  onPeers: (e) => win?.webContents.send('peers', e),
});

// 虚拟串口桥：会话 RX 由 ConnectionManager 转发进来，上行字节由 manager.send 带 vsp 标记原样送出
const bridge = new VirtualPortBridge({
  sendToSession: (id, b64, peer) => manager.send(id, b64, peer, 'vsp'),
  emitData: (e) => win?.webContents.send('vsp-data', e),
  emitStatus: (e) => win?.webContents.send('vsp-status', e),
  logError: (msg) => logError('error', 'connection', msg),
  isSessionOpen: (id) => manager.isSessionOpen(id),
});
manager.setBridgeRxHandler((id, b64) => bridge.onSessionRx(id, b64));

function createWindow() {
  // 移除原生菜单栏（文件/编辑等），获得干净的工具型界面
  Menu.setApplicationMenu(null);

  // 运行时窗口图标（exe 图标由 electron-builder 用 build/icon.ico 注入）
  // 打包后 public/ 内容被 Vite 复制到 dist/，开发态则指向 build/
  const iconPath = app.isPackaged
    ? path.join(__dirname, '../dist/favicon.ico')
    : path.join(__dirname, '../build/icon.ico');

  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#0f1115',
    title: 'CommBridge',
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    frame: false, // 隐藏原生标题栏，使用自定义顶栏 + 窗口控制按钮
    titleBarStyle: 'hidden', // macOS 兼容：避免双层标题区
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // 在外部浏览器打开链接而非内嵌；「关于」栏目新增外链后收敛为协议白名单，
  // 避免渲染端一旦被注入恶意链接时把 file:// / javascript: 之类交给系统直接执行。
  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const { protocol } = new URL(url);
      if (protocol === 'https:' || protocol === 'http:' || protocol === 'mailto:') {
        void shell.openExternal(url);
      }
    } catch {
      // 无法解析的 URL 一律拒绝
    }
    return { action: 'deny' };
  });

  // preload 脚本自身加载失败 / 渲染进程早期错误
  win.webContents.on('preload-error', (_e, preloadPath, error) => {
    logError('error', 'main', tr('预加载脚本失败：{msg}', { msg: error.message }), {
      context: preloadPath,
    });
  });
  win.webContents.on('did-fail-load', (_e, errorCode, errorDescription) => {
    // -3 是用户主动取消导航，不算错误
    if (errorCode === -3) return;
    logError('error', 'main', tr('页面加载失败：{msg}', { msg: errorDescription }), {
      context: tr('错误码 {code}', { code: errorCode }),
    });
  });

  if (!app.isPackaged) {
    win.loadURL('http://localhost:5173');
    // win.webContents.openDevTools({ mode: 'detach' });
  } else {
    win.loadFile(path.join(__dirname, '../dist/index.html'));
  }
}

// 自定义窗口控制（最小化 / 最大化切换 / 关闭），由渲染端顶栏按钮调用
ipcMain.on('window-control', (_e, action: 'min' | 'max' | 'close') => {
  if (!win) return;
  if (action === 'min') win.minimize();
  else if (action === 'max') {
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  } else if (action === 'close') win.close();
});

// 窗口置顶（状态由渲染端持久化到配置文件，启动时由渲染端恢复）
ipcMain.handle('setAlwaysOnTop', (_e, on: boolean): boolean => {
  if (!win) return false;
  win.setAlwaysOnTop(!!on, on ? 'floating' : 'normal');
  return win.isAlwaysOnTop();
});

ipcMain.handle('isAlwaysOnTop', (): boolean => (win ? win.isAlwaysOnTop() : false));

// 界面语言同步：主进程生成的连接状态 / 设备插拔文案随界面语言切换
ipcMain.handle('setLocale', (_e, locale: Locale) => {
  setGlobalLang(locale === 'en' ? 'en' : 'zh');
});

app.whenReady().then(() => {
  initAppLog(() => win);
  createWindow();
  startDeviceMonitor();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  bridge.stopAll();
  if (process.platform !== 'darwin') app.quit();
});

// 定时轮询串口设备，检测插拔并广播 monitor 事件（串口监控的一部分）
function startDeviceMonitor() {
  let known = new Set<string>();
  const tick = async () => {
    try {
      const ports = await manager.listPorts();
      const now = new Set(ports.map((p) => p.path));
      for (const p of ports) {
        if (!known.has(p.path)) {
          win?.webContents.send('monitor', {
            ts: Date.now(),
            kind: 'device-add',
            path: p.path,
            text: tr('串口设备插入 {path}{vendor}', {
              path: p.path,
              vendor: p.manufacturer ? `（${p.manufacturer}）` : '',
            }),
          });
        }
      }
      for (const path of known) {
        if (!now.has(path)) {
          win?.webContents.send('monitor', {
            ts: Date.now(),
            kind: 'device-remove',
            path,
            text: tr('串口设备拔出 {path}', { path }),
          });
        }
      }
      known = now;
    } catch {
      /* ignore */
    }
  };
  setInterval(tick, 2000);
  tick();
}

// ---------- IPC ----------
ipcMain.handle('listSerialPorts', async () => {
  try {
    return await manager.listPorts();
  } catch (e: any) {
    return [];
  }
});

ipcMain.handle('openSession', async (_e, session: Session) => {
  return manager.open(session);
});

ipcMain.handle('closeSession', async (_e, sessionId: string) => {
  return manager.close(sessionId);
});

ipcMain.handle('send', async (_e, sessionId: string, b64: string, peer?: string) => {
  return manager.send(sessionId, b64, peer);
});

ipcMain.handle('listPeers', async (_e, sessionId: string) => manager.listPeers(sessionId));

// ── 虚拟串口桥 IPC ─────────────────────────────────────────────────
ipcMain.handle('vsp-start', async (_e, rule: VirtualPortRule) => bridge.start(rule));
ipcMain.handle('vsp-stop', async (_e, ruleId: string) => { bridge.stop(ruleId); });
ipcMain.handle('vsp-stop-all', async () => { bridge.stopAll(); });
ipcMain.handle('vsp-list', async () => bridge.list());
ipcMain.handle('vsp-self-test', async (_e, ruleId: string) => bridge.selfTest(ruleId));
ipcMain.handle('vsp-set-signals', async (_e, ruleId: string, patch: Partial<VspSignals>) => {
  await bridge.setSignals(ruleId, patch);
});

ipcMain.handle('getSignals', async (_e, sessionId: string) => manager.getSignals(sessionId));

ipcMain.handle('setBreak', async (_e, sessionId: string, on: boolean) => manager.setBreak(sessionId, on));

// 选择本地文件：工作区快照 / 录制文件 / 二进制流发送
ipcMain.handle('pickFile', async (_e, purpose: 'workspace' | 'recording' | 'binary') => {
  if (!win) return null;
  const json = { name: tr('JSON 文件'), extensions: ['json'] };
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: purpose === 'binary' ? tr('选择要发送的二进制文件') : tr('选择 JSON 文件'),
    properties: ['openFile'],
    filters: purpose === 'binary'
      ? [{ name: tr('全部文件'), extensions: ['*'] }]
      : [json, { name: tr('全部文件'), extensions: ['*'] }],
  });
  if (canceled || !filePaths.length) return null;
  try {
    const st = fs.statSync(filePaths[0]);
    return { path: filePaths[0], name: path.basename(filePaths[0]), size: st.size };
  } catch {
    return null;
  }
});

// 读取整份 UTF-8 文本（用于导入快照 / 录制），上限 8MB 防止误选超大文件卡死渲染端
ipcMain.handle('readTextFile', async (_e, filePath: string) => {
  const st = fs.statSync(filePath);
  if (st.size > 8 * 1024 * 1024) throw new Error(tr('文件超过 8MB，无法一次性读取'));
  return fs.readFileSync(filePath, 'utf-8');
});

// 按区间读取文件并返回 base64，供分块流式发送复用已有的 send 通道
ipcMain.handle('readFileChunk', async (_e, filePath: string, offset: number, length: number) => {
  const size = Math.max(0, Math.min(1024 * 1024, Math.floor(length)));
  if (size === 0) return '';
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(size);
    const n = fs.readSync(fd, buf, 0, size, Math.max(0, Math.floor(offset)));
    return buf.subarray(0, n).toString('base64');
  } finally {
    fs.closeSync(fd);
  }
});

ipcMain.handle('setSignals', async (_e, sessionId: string, rts: boolean, dtr: boolean) => {
  return manager.setSignals(sessionId, rts, dtr);
});

ipcMain.handle('setForward', async (_e, rules) => {
  manager.setForward(rules);
});

ipcMain.handle('getAppPath', async () => app.getAppPath());

// 「关于」栏目：版本与运行时诊断信息；不暴露任何凭证或用户数据
ipcMain.handle('app-info', async (): Promise<AppInfo> => ({
  version: app.getVersion(),
  productName: app.getName(),
  electron: process.versions.electron || '',
  node: process.versions.node || '',
  chrome: process.versions.chrome || '',
  platform: process.platform,
  arch: process.arch,
  configPath: CONFIG_PATH,
  logDir: getLogDir(),
}));

ipcMain.handle('app-copy-text', async (_e, text: string): Promise<boolean> => {
  try {
    clipboard.writeText(String(text || ''));
    return true;
  } catch {
    return false;
  }
});

// 选择 PEM 证书 / 私钥文件（用于 MQTT mTLS）
ipcMain.handle('selectCertFile', async () => {
  if (!win) return null;
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: tr('选择证书文件（PEM）'),
    properties: ['openFile'],
    filters: [
      { name: tr('证书 / 私钥'), extensions: ['pem', 'crt', 'cer', 'key', 'ca-bundle'] },
      { name: tr('全部文件'), extensions: ['*'] },
    ],
  });
  return canceled || !filePaths.length ? null : filePaths[0];
});

// 读取整份应用配置（不存在时返回 null）
ipcMain.handle('loadConfig', async () => {
  try {
    if (!fs.existsSync(CONFIG_PATH)) return null;
    const raw = fs.readFileSync(CONFIG_PATH, 'utf-8');
    return JSON.parse(raw) as PersistedConfig;
  } catch (e: any) {
    // 静默回退会掩盖配置文件损坏，这里留一条可追溯记录（只记错误消息，不记内容）
    logConfigFailure('load', e?.message || String(e));
    return null;
  }
});

// 整份应用配置落盘到可执行文件同目录
ipcMain.handle('saveConfig', async (_e, config: PersistedConfig) => {
  try {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), 'utf-8');
    return { ok: true, path: CONFIG_PATH };
  } catch (e: any) {
    logConfigFailure('save', e?.message || String(e));
    return { ok: false, message: e?.message || String(e) };
  }
});

ipcMain.handle('saveLog', async (_e, b64: string, defaultName: string) => {
  if (!win) return { ok: false };
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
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
