// 共享类型定义：主进程与渲染端共用

export type SessionKind = 'serial' | 'tcp-client' | 'tcp-server' | 'udp' | 'mqtt-client';

/** 界面语言：zh = 简体中文，en = English */
export type Locale = 'zh' | 'en';

export type ConnectionStatus = 'idle' | 'connecting' | 'open' | 'closed' | 'error';

export interface SerialConfig {
  path: string;
  baudRate: number;
  dataBits: 5 | 6 | 7 | 8;
  stopBits: 1 | 1.5 | 2;
  parity: 'none' | 'even' | 'odd' | 'mark' | 'space';
  // 流控：none=无, hardware=RTS/CTS, software=XON/XOFF
  flowControl: 'none' | 'hardware' | 'software';
  rts: boolean;
  dtr: boolean;
}

export interface NetConfig {
  type: 'tcp-client' | 'tcp-server' | 'udp';
  host: string; // 客户端/服务端绑定或 UDP 目标
  port: number;
  localPort?: number; // UDP 本地端口
  // UDP 扩展：广播 / 组播（tcp-* 会话忽略）
  broadcast?: boolean; // 允许发往受限广播地址
  multicastGroup?: string; // 加入的组播地址，例如 239.1.2.3
  multicastInterface?: string; // 组播网卡地址，留空由系统选择
}

// MQTT 客户端配置：订阅主题的报文进 RX，发布走 TX
export interface MqttConfig {
  type: 'mqtt-client';
  url: string; // mqtt://host:1883 或 ws(s)://host:8084/mqtt
  clientId: string; // 留空则由库自动生成
  username: string;
  password: string;
  subscribeTopic: string; // 支持逗号分隔多个主题（可含 + / # 通配符）
  publishTopic: string;
  qos: 0 | 1 | 2;
  retain: boolean;
  // mTLS：使能后读取 CA / 客户端证书 / 客户端私钥（PEM 文件路径）
  tlsEnabled: boolean;
  caCertPath: string;
  clientCertPath: string;
  clientKeyPath: string;
  rejectUnauthorized: boolean; // 是否校验证书链与主机名，默认 true
}

export interface Session {
  id: string;
  kind: SessionKind;
  name: string;
  config: SerialConfig | NetConfig | MqttConfig;
  status: ConnectionStatus;
  statusText: string;
  rxBytes: number;
  txBytes: number;
  // 断线自动重连（MQTT 由客户端库自身重连，界面上仍可开启但不会重复调度）
  autoReconnect?: boolean;
  reconnectDelayMs?: number; // 默认 2000ms，最小 200ms
}

// 收发数据事件（base64 传输 Buffer，避免二进制跨进程损耗）
export interface DataEvent {
  sessionId: string;
  dir: 'rx' | 'tx';
  ts: number; // epoch ms
  b64: string;
  peer?: string; // 网络对端地址（UDP/TCP 服务端多连接时标识来源）
}

export interface StatusEvent {
  sessionId: string;
  status: ConnectionStatus;
  text: string;
}

export interface ErrorEvent {
  sessionId: string;
  message: string;
}

// 转发规则：将 sourceId 收到的数据转发到 targetIds 中已打开的会话
export interface ForwardRule {
  sourceId: string;
  targetIds: string[];
}

// 监控事件（串口/会话活动、设备插拔）
export interface MonitorEvent {
  ts: number;
  kind: 'open' | 'close' | 'error' | 'device-add' | 'device-remove';
  sessionId?: string;
  sessionName?: string;
  text: string;
  path?: string; // 设备插拔事件对应的串口路径（用于热插拔自动重开）
}

export interface PortInfo {
  path: string;
  manufacturer?: string;
  serialNumber?: string;
  pnpId?: string;
  locationId?: string;
  productId?: string;
  vendorId?: string;
}

// ── 虚拟串口桥（v1.9）────────────────────────────────────────────────
/**
 * 后端 A 'com'：依赖用户自行安装的 com0com / VSPD 内核驱动端口对，
 * CommBridge 打开其中一端（comPort），另一端（comPeerPort）留给第三方上位机。
 * 后端 B 'tcp'：CommBridge 内置 TCP + RFC 2217 服务，零管理员权限。
 * 每条规则绑定唯一 sessionId，实现「多会话各自独立映射」。
 */
export type VirtualPortBackend = 'com' | 'tcp';

export interface VirtualPortRule {
  id: string;
  sessionId: string;
  backend: VirtualPortBackend;
  enabled: boolean;
  comPort: string;
  comPeerPort: string;
  baudRate: number;
  tcpPort: number;
  /** TCP 后端只监听 127.0.0.1，避免把桥接端口暴露到局域网 */
  localOnly: boolean;
  /** TCP 服务端会话定向下发时的目标 peer；留空为广播 */
  targetPeer: string;
}

/** 三态信号线：null = 驱动不支持 / 未上报，不显示为低电平 */
export interface VspSignals {
  cts: boolean | null;
  dsr: boolean | null;
  dcd: boolean | null;
  ri: boolean | null;
  rts: boolean | null;
  dtr: boolean | null;
  brk: boolean | null;
}

/** VSP 面板专用数据流：in = 上位机→远端，out = 远端→上位机 */
export interface VspEvent {
  ruleId: string;
  sessionId: string;
  dir: 'in' | 'out';
  ts: number;
  b64: string;
}

export interface VspStatus {
  ruleId: string;
  sessionId: string;
  backend: VirtualPortBackend;
  running: boolean;
  endpoint: string;
  message: string;
  signals: VspSignals;
  clients: number;
  baudRate: number;
  /** 明确列出无法真实仿真的能力（BREAK / 波特率 pacing） */
  limits: string[];
}

/** 端口对自检结果；message / checks 由主进程用 tr() 翻译后下发，UI 直接展示。 */
export interface VspSelfTestResult {
  ok: boolean;
  ruleId: string;
  backend: VirtualPortBackend;
  endpoint: string;
  message: string;
  checks: string[];
}

/** 「关于」栏目展示的运行时诊断信息，由主进程一次性下发。 */
export interface AppInfo {
  version: string;
  productName: string;
  electron: string;
  node: string;
  chrome: string;
  platform: string;
  arch: string;
  configPath: string;
  logDir: string;
}

// 快捷指令（别名 + 内容 + 模式），可保存并在发送面板复用 / 修改
export interface QuickCommand {
  name: string; // 别名
  text: string; // 指令内容
  mode: 'ascii' | 'hex';
}

// 批量发送：单步 = 一条命令 + 发送前延时 + 重复次数 / 间隔
export interface BatchStep {
  id: string;
  name: string;
  text: string;
  mode: 'ascii' | 'hex';
  delayMs: number; // 本命令第一次发送前的等待
  repeat: number; // 重复发送次数（>=1）
  intervalMs: number; // 相邻两次重复之间的等待
}

export interface BatchPlan {
  id: string;
  name: string;
  steps: BatchStep[];
}

// 自动应答规则：收到匹配报文后，在同一会话回复
export interface AutoReplyRule {
  id: string;
  name: string;
  enabled: boolean;
  sessionIds: string[]; // 空数组 = 作用于所有会话
  matchMode: 'ascii' | 'hex';
  match: string; // 接收模式：\[N:#var] 捕获、\[N] 跳过、\[N:calc(...)] 校验
  replyMode: 'ascii' | 'hex';
  reply: string; // 回复模式：\[N:gets(#var)] 回填、\[N:calc(...)] 计算
  /** 帧内捕获变量是否写入全局变量表（默认 false，保持旧规则行为） */
  storeVars?: boolean;
  /** 匹配方式：pattern = 原有字节模式；json = HTTP 响应 body 的 JSON 字段匹配 */
  matchKind?: 'pattern' | 'json';
  /** JSON 规则：条件路径，例如 $.code；期望值留空表示「路径存在即命中」 */
  jsonPath?: string;
  jsonExpect?: string;
  /** JSON 规则：把路径取值写入全局变量，供回复模板 \[var(#name)] 引用 */
  jsonBindings?: JsonBinding[];
  /** JSON 规则：是否先剥离 HTTP 状态行与响应头（默认 true） */
  jsonStripHttp?: boolean;
}

/** JSON 规则的一条取值映射：$.data.token -> 全局变量 token */
export interface JsonBinding {
  path: string;
  varName: string;
}

// ── 全局变量表 ───────────────────────────────────────────────────────
/** 变量值如何序列化成字节 */
export type VariableEncoding = 'utf8' | 'hex' | 'u8' | 'u16le' | 'u16be' | 'u32le' | 'u32be';

/**
 * 跨报文 / 跨会话的命名值。发送框用 \[var(#name)] 引用；
 * 自动应答可把 \[N:#name] 捕获的字节写入，再在回复里回填。
 */
export interface Variable {
  id: string;
  name: string; // [A-Za-z_]\w*，全局唯一，最长 64
  value: string; // 统一存字符串，按 encoding 解释
  encoding: VariableEncoding;
  readonly: boolean; // true 时自动应答不可覆盖
  persist: boolean; // false = 本次运行有效，不写盘
  updatedAt: number;
}

// ── 帧封装（自定义附加位）──────────────────────────────────────────────
// 一段附加位。head 段按数组顺序拼在正文前，tail 段按顺序拼在正文后。
export type EnvelopeSegmentKind = 'literal' | 'checksum' | 'length' | 'counter' | 'timestamp';

export interface EnvelopeSegment {
  id: string;
  kind: EnvelopeSegmentKind;
  place: 'head' | 'tail';
  enabled: boolean;
  // literal：固定字符串（支持 \xHH / \r \n 等转义）
  text?: string;
  mode?: 'ascii' | 'hex';
  // checksum：算法 + 输出宽度 + 计算范围 + 字节序
  algo?: string;
  width?: number; // 输出字节数 1~8
  littleEndian?: boolean;
  rangeStart?: number; // 计算范围起点（相对「已生成字节」，含）；默认 0
  rangeEnd?: number; // 终点（不含）；-1 或省略 = 到末尾
  // length：统计谁的长度
  lengthTarget?: 'body' | 'all'; // body=仅正文；all=本段之前已生成的全部字节（含帧头）
  // counter：自增流水号
  counterStart?: number;
  counterStep?: number;
  counterMax?: number; // 超过后回绕到 counterStart；0 = 不回绕
  // timestamp：s / ms，输出宽度与字节序复用 width / littleEndian
  timeUnit?: 's' | 'ms';
}

export interface EnvelopePlan {
  id: string;
  name: string;
  enabled: boolean; // 该方案是否启用
  segments: EnvelopeSegment[];
  // 生效范围：manual=手动/快捷/定时；all=再叠加批量发送（自动应答始终不套用，避免环回误封装）
  scope: 'manual' | 'all';
  counter: number; // 当前流水号（随配置持久化）
}

// ── 变量递增扫描发送 ───────────────────────────────────────────────────
// 报文模板里用 \[N:var(#name)]（大端）或 \[N:re(var(#name))]（小端）标记变量字节。
// 每条发送前把变量替换为当前值，再重新计算模板中的 \[N:calc(...)] 校验字段，
// 因此校验总是基于「替换后的字节」，不会出现校验与变量不一致。
export interface SweepPlan {
  id: string;
  name: string;
  text: string; // 报文模板（支持动态校验字段 + var 变量字段）
  mode: 'ascii' | 'hex';
  varName: string; // 与模板中 var(#name) 一致的变量名
  start: number; // 起始值（含）
  end: number; // 最大值（含），到顶即停止本轮
  step: number; // 步长，> 0
  delayMs: number; // 相邻两条之间的延时
  startDelayMs: number; // 开始前的等待
  rounds: number; // 整轮重复次数，>= 1
}

// 变量扫描的逐条发送结果（用于界面回看与 CSV 导出；不写入配置文件）
export interface SweepResult {
  ts: number;
  planId: string;
  planName: string;
  sessionId: string;
  sessionName: string;
  round: number;
  index: number; // 本轮第几条，从 1 起
  total: number; // 本轮总条数
  value: number; // 当帧变量值
  frameHex: string; // 实际发出的字节（含重算后的校验）
  ok: boolean;
  message: string;
}

// 启动时自动新建的默认会话配置
export interface AutoStartConfig {
  enabled: boolean;
  kind: SessionKind;
  autoConnect: boolean; // 新建后自动尝试打开连接
  templateId?: string; // 可选：从某个已保存会话复制参数（空 = 使用类型默认值）
}

// 落盘到配置文件的会话（剥离运行期字段，仅保留可重建的静态信息）
export interface PersistedSession {
  id: string;
  kind: SessionKind;
  name: string;
  config: SerialConfig | NetConfig | MqttConfig;
  autoReconnect?: boolean;
  reconnectDelayMs?: number;
}

// 整份应用配置（保存在可执行文件同目录的 commbridge.config.json）
export interface PersistedConfig {
  version: number;
  sessions: PersistedSession[];
  forwardRules: ForwardRule[];
  quick: QuickCommand[];
  history: string[];
  theme: 'dark' | 'light';
  batchPlans?: BatchPlan[];
  autoReplyRules?: AutoReplyRule[];
  autoReplyCooldownMs?: number; // 每条规则+会话的应答后 RX 抑制窗口，默认 50ms
  autoFrameTimeoutMs?: number; // 流式拼帧静默超时，默认 80ms
  envelopePlans?: EnvelopePlan[]; // 帧封装（自定义附加位）方案
  alwaysOnTop?: boolean; // 窗口置顶状态
  locale?: Locale; // 界面语言
  autoStart?: AutoStartConfig; // 启动时自动新建默认会话
  sweepPlans?: SweepPlan[]; // 变量递增扫描方案
  dissectDef?: string; // 协议字段解析的工作区文本（每行一条）
  dissectPreset?: string; // 当前选用的内置解析模板 id（未选中自定义模板时生效）
  dissectPlans?: DissectPlan[]; // 用户保存的自定义解析模板（可命名别名）
  activeDissectId?: string; // 当前选中的自定义模板 id；空串表示内置 / 未保存草稿
  frameGapMs?: number; // 数据视图帧边界分组的静默间隔
  sidebarCollapsed?: boolean; // 左侧会话栏是否收起（界面布局偏好）
  variables?: Variable[]; // 全局变量表（persist=false 的项不写盘）
  virtualPorts?: VirtualPortRule[]; // 虚拟串口桥映射规则
}

/**
 * 用户保存的自定义解析模板。name 即界面上的「别名」，
 * 多套模板随 commbridge.config.json 持久化，切换会话 / 重启后仍可选用。
 */
export interface DissectPlan {
  id: string;
  name: string;
  text: string;
  fromPreset?: string; // 由哪个内置模板派生（仅用于展示来源）
}

// 渲染端日志行
export interface LogLine {
  key: string;
  ts: number;
  dir: 'rx' | 'tx' | 'sys';
  peer?: string;
  b64: string;
}

// ── 运行错误 / 崩溃日志 ───────────────────────────────────────────────
/** 级别：crash=进程崩溃或异常退出，error=运行错误，warn=警告 */
export type AppLogLevel = 'crash' | 'error' | 'warn';
/** 来源：main=主进程，renderer=渲染进程，connection=连接层，ipc=跨进程调用，config=配置读写，system=系统事件 */
export type AppLogSource = 'main' | 'renderer' | 'connection' | 'ipc' | 'config' | 'system';

export interface AppLogEntry {
  id: string;
  ts: number;
  level: AppLogLevel;
  source: AppLogSource;
  /** 已经过脱敏的简短描述（不含报文内容 / 密码 / 私钥路径） */
  message: string;
  /** 已经过脱敏的调用堆栈（可选） */
  stack?: string;
  /** 关联会话 ID（可选，仅 ID 不含配置内容） */
  sessionId?: string;
  /** 附加上下文（已脱敏，例如错误码、进程类型、退出原因） */
  context?: string;
}

/** 日志文件信息（用于抽屉展示与轮转） */
export interface AppLogFile {
  name: string;
  size: number;
  mtime: number;
}

/** 日志抽屉一次拉取的快照 */
export interface AppLogSnapshot {
  entries: AppLogEntry[]; // 最新在前，最多 MAX_LOG_ENTRIES 条
  files: AppLogFile[];
  dir: string; // 日志目录绝对路径
  crashDumps: string; // Electron minidump 目录
  totalBytes: number;
  retainedDays: number;
  maxFileBytes: number;
}

/**
 * 上次异常退出提示。reason / detail 存的是中文 i18n key（不是已翻译文本），
 * 由渲染端用 t() 渲染，保证用户切换语言后提示也跟着变。
 */
export interface CrashNotice {
  ts: number; // 上次会话的启动时间
  reason: string;
  detail?: string;
  pid?: number;
  version?: string;
}

// ── 调试增强（v1.7）─────────────────────────────────────────────────
/** TCP 服务端的客户端列表变化 */
export interface PeerEvent {
  sessionId: string;
  peers: string[]; // "ip:port"
}

/** 串口输入信号线（调制解调器状态位） */
export type ModemLine = 'cts' | 'dsr' | 'dcd' | 'ri';
/** true=有效，false=无效，null=驱动/平台不支持或读取失败（界面应显示「不支持」而不是熄灭） */
export type SignalLevel = boolean | null;

/**
 * 完整串口控制信号栈：4 条输入线 + 3 条输出/线路控制状态 + 每条输入线的可用性。
 * 输出线取「主进程最后一次成功下发」的值，避免把「驱动没上报」误显示成低电平。
 */
export interface SerialSignals {
  cts: SignalLevel;
  dsr: SignalLevel;
  dcd: SignalLevel;
  ri: SignalLevel;
  rts: boolean;
  dtr: boolean;
  brk: boolean;
  supported: Record<ModemLine, boolean>;
  source: 'native' | 'fallback';
}

/** 选择本地文件后的元信息；正文 / 分块由后续 IPC 按需读取 */
export interface PickedFile {
  path: string;
  name: string;
  size: number;
}

/** 录制的一帧（与 LogLine 同源，去掉渲染用的 key） */
export interface RecordedFrame {
  ts: number;
  dir: 'rx' | 'tx' | 'sys';
  b64: string;
  peer?: string;
}

export interface Recording {
  kind: 'commbridge-recording';
  version: number;
  sessionId: string;
  sessionName: string;
  startedAt: number;
  frames: RecordedFrame[];
}

// 渲染端调用主进程的 API（通过 preload 注入 window.api）
export interface CommAPI {
  listSerialPorts(): Promise<PortInfo[]>;
  openSession(session: Session): Promise<{ ok: boolean; message?: string }>;
  closeSession(sessionId: string): Promise<void>;
  /** peer 仅对 TCP 服务端有效：留空 = 广播，指定 = 只发给该客户端 */
  send(sessionId: string, b64: string, peer?: string): Promise<{ ok: boolean; message?: string }>;
  setSignals(sessionId: string, rts: boolean, dtr: boolean): Promise<void>;
  onData(cb: (e: DataEvent) => void): void;
  onStatus(cb: (e: StatusEvent) => void): void;
  onError(cb: (e: ErrorEvent) => void): void;
  offData(cb: (e: DataEvent) => void): void;
  offStatus(cb: (e: StatusEvent) => void): void;
  offError(cb: (e: ErrorEvent) => void): void;
  saveLog(b64: string, defaultName: string): Promise<{ ok: boolean; path?: string; message?: string }>;
  getAppPath(): Promise<string>;
  getAppInfo(): Promise<AppInfo>;
  copyText(text: string): Promise<boolean>;
  selectCertFile(): Promise<string | null>; // 选择 PEM 证书/私钥文件，取消返回 null
  windowControl(action: 'min' | 'max' | 'close'): void;
  setAlwaysOnTop(on: boolean): Promise<boolean>;
  isAlwaysOnTop(): Promise<boolean>;
  setLocale(locale: Locale): Promise<void>; // 同步界面语言到主进程（连接状态 / 设备插拔文案）
  setForward(rules: ForwardRule[]): Promise<void>;
  loadConfig(): Promise<PersistedConfig | null>;
  saveConfig(config: PersistedConfig): Promise<{ ok: boolean; path?: string; message?: string }>;
  onMonitor(cb: (e: MonitorEvent) => void): void;
  offMonitor(cb: (e: MonitorEvent) => void): void;

  // ── 运行错误 / 崩溃日志 ────────────────────────────────────────────
  /** 上报一条渲染端错误（单向发送，不等待主进程返回，避免错误路径再次抛错） */
  appLogAppend(entry: Omit<AppLogEntry, 'id'>): void;
  /** 拉取日志快照（最近条目 + 文件清单 + 目录信息） */
  appLogList(): Promise<AppLogSnapshot>;
  /** 清空全部日志文件（保留目录与会话标记） */
  appLogClear(): Promise<{ ok: boolean; message?: string }>;
  /** 在系统文件管理器中打开日志目录 */
  appLogOpenDir(): Promise<void>;
  /** 导出日志为文本文件（复用 saveLog 的保存对话框） */
  appLogExport(b64: string, defaultName: string): Promise<{ ok: boolean; path?: string; message?: string }>;
  /** 读取「上次异常退出」提示（幂等，可重复读取；隐藏由渲染端负责） */
  appLogTakeCrashNotice(): Promise<CrashNotice | null>;
  /** 实时推送新日志（主进程写盘后广播，抽屉即时刷新） */
  onAppLog(cb: (e: AppLogEntry) => void): void;
  offAppLog(cb: (e: AppLogEntry) => void): void;

  // ── 调试增强 ──────────────────────────────────────────────────────
  /** 查询 TCP 服务端当前客户端列表 */
  listPeers(sessionId: string): Promise<string[]>;
  onPeers(cb: (e: PeerEvent) => void): void;
  offPeers(cb: (e: PeerEvent) => void): void;
  /** 读取串口输入信号线；非串口 / 未打开返回 null */
  getSignals(sessionId: string): Promise<SerialSignals | null>;
  /** 设置 / 清除串口 BREAK */
  setBreak(sessionId: string, on: boolean): Promise<void>;
  /** 选择本地文件（工作区快照 / 录制文件 / 二进制流） */
  pickFile(purpose: 'workspace' | 'recording' | 'binary'): Promise<PickedFile | null>;
  /** 读取整份 UTF-8 文本（上限 8MB） */
  readTextFile(path: string): Promise<string>;
  /** 读取文件指定区间并返回 base64（用于分块流式发送） */
  readFileChunk(path: string, offset: number, length: number): Promise<string>;

  // ── 虚拟串口桥 ────────────────────────────────────────────────────
  vspStart(rule: VirtualPortRule): Promise<{ ok: boolean; message?: string }>;
  vspStop(ruleId: string): Promise<void>;
  vspStopAll(): Promise<void>;
  vspList(): Promise<VspStatus[]>;
  vspSelfTest(ruleId: string): Promise<VspSelfTestResult>;
  vspSetSignals(ruleId: string, patch: Partial<Pick<VspSignals, 'rts' | 'dtr' | 'brk'>>): Promise<void>;
  onVspData(cb: (e: VspEvent) => void): void;
  offVspData(cb: (e: VspEvent) => void): void;
  onVspStatus(cb: (e: VspStatus) => void): void;
  offVspStatus(cb: (e: VspStatus) => void): void;
}

declare global {
  interface Window {
    api: CommAPI;
  }
}
