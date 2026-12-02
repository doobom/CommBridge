import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppInfo,
  AppLogEntry,
  AppLogSnapshot,
  CommAPI,
  CrashNotice,
  DataEvent,
  ErrorEvent,
  MonitorEvent,
  PersistedConfig,
  PeerEvent,
  PickedFile,
  PortInfo,
  SerialSignals,
  StatusEvent,
  VirtualPortRule,
  VspEvent,
  VspSelfTestResult,
  VspSignals,
  VspStatus,
} from '../src/types';

// 跟踪包装函数，确保 off 能精确移除
function track<K extends keyof CommAPI>() {
  const map = new WeakMap<(...a: any[]) => void, (...a: any[]) => void>();
  return {
    on(channel: string, cb: (...a: any[]) => void) {
      const wrapper = (_e: any, ...args: any[]) => cb(...args);
      map.set(cb, wrapper);
      ipcRenderer.on(channel, wrapper);
    },
    off(channel: string, cb: (...a: any[]) => void) {
      const wrapper = map.get(cb);
      if (wrapper) ipcRenderer.removeListener(channel, wrapper);
    },
  };
}

const dataT = track();
const statusT = track();
const errorT = track();
const monitorT = track();
const appLogT = track();
const peersT = track();
const vspDataT = track();
const vspStatusT = track();

const api: CommAPI = {
  listSerialPorts: () => ipcRenderer.invoke('listSerialPorts') as Promise<PortInfo[]>,
  openSession: (session) => ipcRenderer.invoke('openSession', session),
  closeSession: (sessionId) => ipcRenderer.invoke('closeSession', sessionId),
  send: (sessionId, b64, peer) => ipcRenderer.invoke('send', sessionId, b64, peer),
  setSignals: (sessionId, rts, dtr) => ipcRenderer.invoke('setSignals', sessionId, rts, dtr),
  saveLog: (b64, defaultName) => ipcRenderer.invoke('saveLog', b64, defaultName),
  getAppPath: () => ipcRenderer.invoke('getAppPath'),
  getAppInfo: () => ipcRenderer.invoke('app-info') as Promise<AppInfo>,
  copyText: (text: string) => ipcRenderer.invoke('app-copy-text', text) as Promise<boolean>,
  selectCertFile: () => ipcRenderer.invoke('selectCertFile') as Promise<string | null>,
  windowControl: (action) => ipcRenderer.send('window-control', action),
  setAlwaysOnTop: (on) => ipcRenderer.invoke('setAlwaysOnTop', on) as Promise<boolean>,
  isAlwaysOnTop: () => ipcRenderer.invoke('isAlwaysOnTop') as Promise<boolean>,
  setLocale: (locale) => ipcRenderer.invoke('setLocale', locale) as Promise<void>,
  setForward: (rules) => ipcRenderer.invoke('setForward', rules),
  loadConfig: () => ipcRenderer.invoke('loadConfig') as Promise<PersistedConfig | null>,
  saveConfig: (config) => ipcRenderer.invoke('saveConfig', config),
  onMonitor: (cb) => monitorT.on('monitor', cb as (e: MonitorEvent) => void),
  offMonitor: (cb) => monitorT.off('monitor', cb as (e: MonitorEvent) => void),
  // ── 运行错误 / 崩溃日志 ────────────────────────────────────────────
  appLogAppend: (entry) => ipcRenderer.send('app-log-append', entry),
  appLogList: () => ipcRenderer.invoke('app-log-list') as Promise<AppLogSnapshot>,
  appLogClear: () => ipcRenderer.invoke('app-log-clear') as Promise<{ ok: boolean; message?: string }>,
  appLogOpenDir: () => ipcRenderer.invoke('app-log-open-dir') as Promise<void>,
  appLogExport: (b64, defaultName) => ipcRenderer.invoke('app-log-export', b64, defaultName),
  appLogTakeCrashNotice: () => ipcRenderer.invoke('app-log-take-crash-notice') as Promise<CrashNotice | null>,
  onAppLog: (cb) => appLogT.on('app-log', cb as (e: AppLogEntry) => void),
  offAppLog: (cb) => appLogT.off('app-log', cb as (e: AppLogEntry) => void),
  onData: (cb) => dataT.on('data', cb),
  onStatus: (cb) => statusT.on('status', cb),
  onError: (cb) => errorT.on('error', cb),
  offData: (cb) => dataT.off('data', cb),
  offStatus: (cb) => statusT.off('status', cb),
  offError: (cb) => errorT.off('error', cb),
  // ── 调试增强 ──────────────────────────────────────────────────────
  listPeers: (sessionId) => ipcRenderer.invoke('listPeers', sessionId) as Promise<string[]>,
  onPeers: (cb) => peersT.on('peers', cb as (e: PeerEvent) => void),
  offPeers: (cb) => peersT.off('peers', cb as (e: PeerEvent) => void),
  getSignals: (sessionId) => ipcRenderer.invoke('getSignals', sessionId) as Promise<SerialSignals | null>,
  setBreak: (sessionId, on) => ipcRenderer.invoke('setBreak', sessionId, on) as Promise<void>,
  pickFile: (purpose) => ipcRenderer.invoke('pickFile', purpose) as Promise<PickedFile | null>,
  readTextFile: (p) => ipcRenderer.invoke('readTextFile', p) as Promise<string>,
  readFileChunk: (p, offset, length) => ipcRenderer.invoke('readFileChunk', p, offset, length) as Promise<string>,
  // ── 虚拟串口桥 ──────────────────────────────────────────────────
  vspStart: (rule: VirtualPortRule) => ipcRenderer.invoke('vsp-start', rule) as Promise<{ ok: boolean; message?: string }>,
  vspStop: (ruleId) => ipcRenderer.invoke('vsp-stop', ruleId) as Promise<void>,
  vspStopAll: () => ipcRenderer.invoke('vsp-stop-all') as Promise<void>,
  vspList: () => ipcRenderer.invoke('vsp-list') as Promise<VspStatus[]>,
  vspSelfTest: (ruleId: string) => ipcRenderer.invoke('vsp-self-test', ruleId) as Promise<VspSelfTestResult>,
  vspSetSignals: (ruleId: string, patch: Partial<Pick<VspSignals, 'rts' | 'dtr' | 'brk'>>) =>
    ipcRenderer.invoke('vsp-set-signals', ruleId, patch) as Promise<void>,
  onVspData: (cb) => vspDataT.on('vsp-data', cb as (e: VspEvent) => void),
  offVspData: (cb) => vspDataT.off('vsp-data', cb as (e: VspEvent) => void),
  onVspStatus: (cb) => vspStatusT.on('vsp-status', cb as (e: VspStatus) => void),
  offVspStatus: (cb) => vspStatusT.off('vsp-status', cb as (e: VspStatus) => void),
};

contextBridge.exposeInMainWorld('api', api);
