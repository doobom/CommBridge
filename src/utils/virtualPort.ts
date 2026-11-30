/** 虚拟串口桥的规则模型 / 规整 / 冲突检测纯函数层。 */
import type { PortInfo, VirtualPortBackend, VirtualPortRule, VspSignals } from '../types';

export const VSP_BACKENDS: VirtualPortBackend[] = ['com', 'tcp'];
export const MAX_VSP_RULES = 16;
export const DEFAULT_VSP_TCP_PORT = 2217;
export const DEFAULT_VSP_BAUD = 9600;
export const VSP_EVENT_LIMIT = 2000;

export const EMPTY_VSP_SIGNALS: VspSignals = {
  cts: null, dsr: null, dcd: null, ri: null,
  rts: null, dtr: null, brk: false,
};

let seq = 0;
export function makeVspId(): string {
  seq += 1;
  return `vsp-${Date.now().toString(36)}-${seq.toString(36)}`;
}

/** 从 serialport.list() 的结果里识别虚拟端口对（com0com / Eltima VSPD / VSPE 等）。 */
export function isVirtualPort(p: PortInfo): boolean {
  const text = [p.path, p.manufacturer, p.pnpId, p.productId, p.vendorId]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return /com0com|cnc[ab]\d|eltima|virtual serial|vspd|vspe|virtual port|null-modem/.test(text);
}

const str = (v: unknown, fallback = ''): string =>
  typeof v === 'string' ? v.slice(0, 120) : fallback;

const num = (v: unknown, fallback: number, min: number, max: number): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : fallback;
};

/** 把任意来源（旧配置 / 快照导入 / IPC）规整成安全的规则数组。 */
export function normalizeVirtualPorts(raw: unknown): VirtualPortRule[] {
  if (!Array.isArray(raw)) return [];
  const seenSession = new Set<string>();
  const seenTcp = new Set<number>();
  const seenCom = new Set<string>();
  const out: VirtualPortRule[] = [];
  for (const item of raw.slice(0, MAX_VSP_RULES)) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const sessionId = str(r.sessionId);
    const backend: VirtualPortBackend = r.backend === 'com' ? 'com' : 'tcp';
    if (!sessionId || seenSession.has(sessionId)) continue;
    const tcpPort = num(r.tcpPort, DEFAULT_VSP_TCP_PORT, 1, 65535);
    const comPort = str(r.comPort);
    if (backend === 'tcp') {
      if (seenTcp.has(tcpPort)) continue;
      seenTcp.add(tcpPort);
    } else {
      if (!comPort || seenCom.has(comPort)) continue;
      seenCom.add(comPort);
    }
    seenSession.add(sessionId);
    out.push({
      id: str(r.id) || makeVspId(),
      sessionId,
      backend,
      enabled: r.enabled === true,
      comPort,
      comPeerPort: str(r.comPeerPort),
      baudRate: num(r.baudRate, DEFAULT_VSP_BAUD, 300, 921600),
      tcpPort,
      localOnly: r.localOnly !== false,
      targetPeer: str(r.targetPeer),
    });
  }
  return out;
}

export type VspConflictCode =
  | 'EMPTY_SESSION'
  | 'DUP_SESSION'
  | 'EMPTY_COM'
  | 'SAME_COM'
  | 'DUP_COM'
  | 'BAD_TCP'
  | 'DUP_TCP'
  | 'TOO_MANY'
  | '';

/** 保存 / 启动前的规则冲突检测；返回空串表示可用。 */
export function checkVspConflict(rules: VirtualPortRule[], draft: VirtualPortRule): VspConflictCode {
  const others = rules.filter((r) => r.id !== draft.id);
  if (!draft.sessionId) return 'EMPTY_SESSION';
  if (others.some((r) => r.sessionId === draft.sessionId)) return 'DUP_SESSION';
  if (others.length >= MAX_VSP_RULES) return 'TOO_MANY';
  if (draft.backend === 'com') {
    if (!draft.comPort.trim()) return 'EMPTY_COM';
    if (draft.comPeerPort && draft.comPeerPort === draft.comPort) return 'SAME_COM';
    if (others.some((r) => r.backend === 'com' && r.comPort === draft.comPort)) return 'DUP_COM';
  } else {
    if (!Number.isInteger(draft.tcpPort) || draft.tcpPort < 1 || draft.tcpPort > 65535) return 'BAD_TCP';
    if (others.some((r) => r.backend === 'tcp' && r.tcpPort === draft.tcpPort)) return 'DUP_TCP';
  }
  return '';
}

export function vspEndpoint(rule: VirtualPortRule): string {
  return rule.backend === 'com'
    ? rule.comPort || '—'
    : `127.0.0.1:${rule.tcpPort}`;
}

/** 端口对自检探针：固定 ASCII 串，只在虚拟端口对内部流转，绝不注入会话。 */
export const VSP_PROBE_MAGIC = 'CBVSP_PROBE_9F3C21A7';
export const VSP_SELFTEST_TIMEOUT_MS = 1500;

export type VspStartBlock = '' | 'EMPTY_SESSION' | 'SESSION_NOT_OPEN';

/**
 * 桥接启动前置校验。会话未 open 时不允许建立映射：
 * 否则上位机写入的字节会落进不存在的连接，只在状态里留下一行「发送失败」。
 * 配置恢复 / 快照导入后的自动重建同样走这里，由调用方按会话状态决定时机。
 */
export function vspStartBlock(
  rule: Pick<VirtualPortRule, 'sessionId'>,
  isSessionOpen: (sessionId: string) => boolean,
): VspStartBlock {
  if (!rule.sessionId) return 'EMPTY_SESSION';
  if (!isSessionOpen(rule.sessionId)) return 'SESSION_NOT_OPEN';
  return '';
}
