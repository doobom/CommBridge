// 工作区快照：导出 / 导入整份配置。默认排除 MQTT 密码，导入时做完整字段规整，
// 避免手改过或旧版本的快照把 undefined 带进运行期配置导致界面崩溃。
import type {
  MqttConfig,
  NetConfig,
  PersistedConfig,
  PersistedSession,
  SerialConfig,
  SessionKind,
} from '../types';
import { makeDissectId, migrateLegacyDissect, normalizeDissectPlans } from './dissectPlans';
import { normalizeVariables } from './variables';
import { normalizeVirtualPorts } from './virtualPort';

export const WORKSPACE_KIND = 'commbridge-workspace';
export const WORKSPACE_VERSION = 1;

export interface WorkspaceFile {
  kind: string;
  version: number;
  exportedAt: string;
  config: PersistedConfig;
}

export interface WorkspaceResult {
  ok: boolean;
  config?: PersistedConfig;
  /** 错误码，由界面层翻译成中文 */
  error?: string;
  warnings: string[];
  sessions: number;
  secretsOmitted: number;
}

const KINDS: SessionKind[] = ['serial', 'tcp-client', 'tcp-server', 'udp', 'mqtt-client'];

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}
function num(v: unknown, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}
function bool(v: unknown, fallback = false): boolean {
  return typeof v === 'boolean' ? v : fallback;
}
function arr<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

function defaultSerial(): SerialConfig {
  return { path: '', baudRate: 9600, dataBits: 8, stopBits: 1, parity: 'none', flowControl: 'none', rts: false, dtr: false };
}
function defaultNet(kind: 'tcp-client' | 'tcp-server' | 'udp'): NetConfig {
  const base: NetConfig = {
    type: kind,
    host: kind === 'tcp-server' ? '0.0.0.0' : '127.0.0.1',
    port: 8080,
    localPort: 0,
    broadcast: false,
    multicastGroup: '',
    multicastInterface: '',
  };
  return base;
}
function defaultMqtt(): MqttConfig {
  return {
    type: 'mqtt-client',
    url: 'mqtt://127.0.0.1:1883',
    clientId: '',
    username: '',
    password: '',
    subscribeTopic: '',
    publishTopic: '',
    qos: 0,
    retain: false,
    tlsEnabled: false,
    caCertPath: '',
    clientCertPath: '',
    clientKeyPath: '',
    rejectUnauthorized: true,
  };
}

function normalizeConfig(kind: SessionKind, raw: any): SerialConfig | NetConfig | MqttConfig {
  const o = raw && typeof raw === 'object' ? raw : {};
  if (kind === 'serial') {
    const d = defaultSerial();
    return {
      ...d,
      path: str(o.path, d.path),
      baudRate: num(o.baudRate, d.baudRate),
      dataBits: ([5, 6, 7, 8].includes(Number(o.dataBits)) ? Number(o.dataBits) : d.dataBits) as SerialConfig['dataBits'],
      stopBits: ([1, 1.5, 2].includes(Number(o.stopBits)) ? Number(o.stopBits) : d.stopBits) as SerialConfig['stopBits'],
      parity: (['none', 'even', 'odd', 'mark', 'space'].includes(o.parity) ? o.parity : d.parity) as SerialConfig['parity'],
      flowControl: (['none', 'hardware', 'software'].includes(o.flowControl) ? o.flowControl : d.flowControl) as SerialConfig['flowControl'],
      rts: bool(o.rts, d.rts),
      dtr: bool(o.dtr, d.dtr),
    };
  }
  if (kind === 'mqtt-client') {
    const d = defaultMqtt();
    const qos = Number(o.qos);
    return {
      ...d,
      url: str(o.url, d.url),
      clientId: str(o.clientId, d.clientId),
      username: str(o.username, d.username),
      password: str(o.password, d.password),
      subscribeTopic: str(o.subscribeTopic, d.subscribeTopic),
      publishTopic: str(o.publishTopic, d.publishTopic),
      qos: (qos === 0 || qos === 1 || qos === 2 ? qos : d.qos) as MqttConfig['qos'],
      retain: bool(o.retain, d.retain),
      tlsEnabled: bool(o.tlsEnabled, d.tlsEnabled),
      caCertPath: str(o.caCertPath, d.caCertPath),
      clientCertPath: str(o.clientCertPath, d.clientCertPath),
      clientKeyPath: str(o.clientKeyPath, d.clientKeyPath),
      rejectUnauthorized: bool(o.rejectUnauthorized, d.rejectUnauthorized),
    };
  }
  const d = defaultNet(kind as 'tcp-client' | 'tcp-server' | 'udp');
  return {
    ...d,
    type: kind as NetConfig['type'],
    host: str(o.host, d.host),
    port: num(o.port, d.port),
    localPort: num(o.localPort, 0),
    broadcast: bool(o.broadcast, false),
    multicastGroup: str(o.multicastGroup, ''),
    multicastInterface: str(o.multicastInterface, ''),
  };
}

function normalizeSession(raw: any, index: number): PersistedSession | null {
  if (!raw || typeof raw !== 'object') return null;
  const kind: SessionKind = KINDS.includes(raw.kind) ? raw.kind : 'serial';
  const id = str(raw.id) || `imported_${index}_${Date.now().toString(36)}`;
  return {
    id,
    kind,
    name: str(raw.name) || `${kind} ${index + 1}`,
    config: normalizeConfig(kind, raw.config),
    autoReconnect: bool(raw.autoReconnect, false),
    reconnectDelayMs: Math.max(200, num(raw.reconnectDelayMs, 2000)),
  };
}

/** 名称疑似凭证的变量（token / key / password …），导出快照时同样默认剔除值。 */
const SENSITIVE_VAR_RE = /(token|secret|password|passwd|pwd|api[_-]?key|private|credential)/i;

/** 深拷贝并剔除 MQTT 密码与疑似凭证变量；返回剔除条数，供界面提示。 */
export function stripSecrets(config: PersistedConfig): { config: PersistedConfig; count: number } {
  const copy = JSON.parse(JSON.stringify(config)) as PersistedConfig;
  let count = 0;
  for (const s of copy.sessions || []) {
    if (s.kind === 'mqtt-client') {
      const c = s.config as MqttConfig;
      if (c.password) count += 1;
      c.password = '';
    }
  }
  for (const v of copy.variables || []) {
    if (v.value && SENSITIVE_VAR_RE.test(v.name)) {
      count += 1;
      v.value = '';
    }
  }
  return { config: copy, count };
}

export function exportWorkspace(config: PersistedConfig, includeSecrets: boolean): string {
  const { config: safe } = includeSecrets
    ? { config: JSON.parse(JSON.stringify(config)) as PersistedConfig }
    : stripSecrets(config);
  const file: WorkspaceFile = {
    kind: WORKSPACE_KIND,
    version: WORKSPACE_VERSION,
    exportedAt: new Date().toISOString(),
    config: safe,
  };
  return JSON.stringify(file, null, 2);
}

/** 兼容两种输入：本工具导出的快照包装格式，以及裸的 commbridge.config.json。 */
export function parseWorkspace(text: string): WorkspaceResult {
  const empty: WorkspaceResult = { ok: false, warnings: [], sessions: 0, secretsOmitted: 0 };
  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ...empty, error: 'BAD_JSON' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ...empty, error: 'BAD_SHAPE' };
  }
  const raw: any = parsed.kind === WORKSPACE_KIND ? parsed.config : parsed;
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.sessions)) {
    return { ...empty, error: 'BAD_CONFIG' };
  }

  const warnings: string[] = [];
  const sessions: PersistedSession[] = [];
  const seen = new Set<string>();
  raw.sessions.forEach((s: any, i: number) => {
    const n = normalizeSession(s, i);
    if (!n) {
      warnings.push('SKIP_SESSION');
      return;
    }
    // 去重：同一 id 的会话只保留第一条，避免覆盖数据缓冲
    if (seen.has(n.id)) {
      warnings.push('DUP_ID');
      n.id = `${n.id}_${i}`;
    }
    seen.add(n.id);
    sessions.push(n);
  });

  // 旧快照只有单一 dissectDef 草稿；升级为一套可命名的自定义模板，避免解析规则丢失
  const dissectPlans = normalizeDissectPlans(raw.dissectPlans);
  const legacyDissectDef = str(raw.dissectDef, '');
  const dissectPreset = str(raw.dissectPreset, 'custom');
  let activeDissectId = str(raw.activeDissectId, '');
  if (!dissectPlans.length && legacyDissectDef.trim()) {
    const m = migrateLegacyDissect(dissectPlans, legacyDissectDef, dissectPreset, 'Custom', makeDissectId());
    dissectPlans.push(...m.plans);
    activeDissectId = m.activeId;
  }
  if (!dissectPlans.some((p) => p.id === activeDissectId)) activeDissectId = '';

  // 虚拟串口映射随快照一起迁移；剔除指向已删除 / 因去重被改名会话的悬空规则，
  // 否则恢复后会尝试把桥接实例绑到不存在的会话上。
  const sessionIds = new Set(sessions.map((s) => s.id));
  const vspRules = normalizeVirtualPorts(raw.virtualPorts);
  const virtualPorts = vspRules.filter((r) => sessionIds.has(r.sessionId));
  if (virtualPorts.length !== vspRules.length) warnings.push('SKIP_VSP');

  const cfg: PersistedConfig = {
    version: 1,
    sessions,
    forwardRules: arr(raw.forwardRules),
    quick: arr(raw.quick),
    history: arr<string>(raw.history).filter((h) => typeof h === 'string').slice(-30),
    theme: raw.theme === 'light' || raw.theme === 'dark' ? raw.theme : 'dark',
    batchPlans: arr(raw.batchPlans),
    autoReplyRules: arr(raw.autoReplyRules),
    autoReplyCooldownMs: num(raw.autoReplyCooldownMs, 50),
    autoFrameTimeoutMs: num(raw.autoFrameTimeoutMs, 80),
    envelopePlans: arr(raw.envelopePlans),
    alwaysOnTop: bool(raw.alwaysOnTop, false),
    locale: raw.locale === 'en' ? 'en' : 'zh',
    autoStart: raw.autoStart && typeof raw.autoStart === 'object' ? raw.autoStart : undefined,
    sweepPlans: arr(raw.sweepPlans),
    dissectDef: legacyDissectDef,
    dissectPreset,
    dissectPlans,
    activeDissectId,
    frameGapMs: num(raw.frameGapMs, 80),
    sidebarCollapsed: bool(raw.sidebarCollapsed, false),
    variables: normalizeVariables(raw.variables),
    virtualPorts,
  };

  let secretsOmitted = 0;
  for (const s of sessions) {
    if (s.kind === 'mqtt-client' && !(s.config as MqttConfig).password) secretsOmitted += 1;
  }
  if (secretsOmitted) warnings.push('NO_PASSWORD');
  return { ok: true, config: cfg, warnings, sessions: sessions.length, secretsOmitted };
}
