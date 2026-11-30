import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AppLogEntry,
  AutoReplyRule,
  AutoStartConfig,
  BatchPlan,
  CrashNotice,
  DissectPlan,
  EnvelopePlan,
  ForwardRule,
  Locale,
  LogLine,
  MqttConfig,
  MonitorEvent,
  NetConfig,
  PeerEvent,
  PersistedConfig,
  PortInfo,
  QuickCommand,
  Session,
  SessionKind,
  SerialConfig,
  SweepPlan,
  SweepResult,
  Variable,
  VirtualPortRule,
  VspEvent,
  VspStatus,
} from '../types';
import { bytesToBase64, base64ToBytes } from '../utils/base64';
import { bufferToHex, parseSendInput } from '../utils/conversions';
import { buildReply, compileMatchPattern, matchPattern, probeBuffer, type MatchToken } from '../utils/pattern';
import { buildFrame } from '../utils/envelope';
import { findVarName, hexValue, renderSweepFrame, sweepValues } from '../utils/sweep';
import { exportWorkspace, parseWorkspace } from '../utils/workspace';
import { presetText } from '../utils/dissect';
import {
  addDissectPlan,
  makeDissectId,
  migrateLegacyDissect,
  normalizeDissectPlans,
  patchDissectPlan,
  removeDissectPlan,
} from '../utils/dissectPlans';
import {
  makeVariableId,
  mergeCapturedVariables,
  mergeJsonBindings,
  normalizeVariables,
  removeVariable as removeVariableFromList,
  upsertVariable,
  variableBytesMap,
} from '../utils/variables';
import { evalJsonRule } from '../utils/httpJson';
import { checkVspConflict, normalizeVirtualPorts, VSP_EVENT_LIMIT } from '../utils/virtualPort';
import { setGlobalLang, tr } from '../i18n/strings';
import { reportRendererError } from '../utils/errorCapture';

const FWD_KEY = 'cb_forward';
const QUICK_KEY = 'cb_quick';
const HISTORY_KEY = 'cb_history';
const THEME_KEY = 'cb_theme';

function readJSON<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}

const MAX_LINES = 20000;
const utf8 = new TextEncoder();

/** 把系统/提示文本编码为 base64（用于日志行） */
function sysLine(msg: string): string {
  return bytesToBase64(utf8.encode(msg));
}

let seq = 0;
const nextId = () => `s_${Date.now().toString(36)}_${(seq++).toString(36)}`;

function defaultConfig(kind: SessionKind): SerialConfig | NetConfig | MqttConfig {
  if (kind === 'serial') {
    return {
      path: '',
      baudRate: 9600,
      dataBits: 8,
      stopBits: 1,
      parity: 'none',
      flowControl: 'none',
      rts: false,
      dtr: false,
    } as SerialConfig;
  }
  if (kind === 'mqtt-client') {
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
    } as MqttConfig;
  }
  if (kind === 'tcp-client') return { type: 'tcp-client', host: '127.0.0.1', port: 8080 } as NetConfig;
  if (kind === 'tcp-server') return { type: 'tcp-server', host: '0.0.0.0', port: 8080 } as NetConfig;
  return { type: 'udp', host: '127.0.0.1', port: 8080, localPort: 0 } as NetConfig;
}

const KIND_LABEL: Record<SessionKind, string> = {
  serial: '串口',
  'tcp-client': 'TCP 客户端',
  'tcp-server': 'TCP 服务端',
  udp: 'UDP',
  'mqtt-client': 'MQTT 客户端',
};

export function useComm() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [ports, setPorts] = useState<PortInfo[]>([]);
  const [linesVersion, setLinesVersion] = useState(0);
  const [forwardRules, setForwardRulesState] = useState<ForwardRule[]>([]);
  const [monitorLog, setMonitorLog] = useState<MonitorEvent[]>([]);
  // 快捷指令 / 历史 / 主题 —— 统一在此持久化到配置文件
  const [quick, setQuick] = useState<QuickCommand[]>([]);
  const [history, setHistory] = useState<string[]>([]);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  // 自动应答规则与冷却（渲染层执行，仅 RX 触发）
  const [autoReplyRules, setAutoReplyRules] = useState<AutoReplyRule[]>([]);
  const [autoReplyCooldownMs, setAutoReplyCooldownMs] = useState(50);
  const [autoFrameTimeoutMs, setAutoFrameTimeoutMs] = useState(80);
  const [autoReplyLog, setAutoReplyLog] = useState<
    { ts: number; sessionName: string; ruleName: string; ok: boolean; message: string }[]
  >([]);
  // 批量发送方案
  const [batchPlans, setBatchPlans] = useState<BatchPlan[]>([]);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchProgress, setBatchProgress] = useState('');
  // 帧封装（自定义附加位）方案 + 窗口置顶
  const [envelopePlans, setEnvelopePlans] = useState<EnvelopePlan[]>([]);
  const [envelopeError, setEnvelopeError] = useState('');
  const [alwaysOnTop, setAlwaysOnTopState] = useState(false);
  // 界面语言 / 启动默认会话 / 变量递增扫描
  const [locale, setLocaleState] = useState<Locale>('zh');
  const [autoStart, setAutoStartState] = useState<AutoStartConfig>({
    enabled: false,
    kind: 'serial',
    autoConnect: false,
    templateId: '',
  });
  const [sweepPlans, setSweepPlans] = useState<SweepPlan[]>([]);
  const [sweepRunning, setSweepRunning] = useState(false);
  const [sweepProgress, setSweepProgress] = useState('');
  const [sweepResults, setSweepResults] = useState<SweepResult[]>([]);
  // 数据视图增强：帧分组间隔 / 协议字段解析定义（随配置持久化）
  const [frameGapMs, setFrameGapMs] = useState(80);
  // 解析模板：dissectDef 是正在编辑的工作区文本；多套已保存模板可命名别名后切换
  const [dissectDef, setDissectDef] = useState(() => presetText('custom'));
  const [dissectPreset, setDissectPreset] = useState('custom');
  const [dissectPlans, setDissectPlans] = useState<DissectPlan[]>([]);
  const [activeDissectId, setActiveDissectId] = useState('');
  const dissectPlansRef = useRef<DissectPlan[]>([]);
  dissectPlansRef.current = dissectPlans;
  // 界面布局：左侧栏收起状态随配置持久化
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  // 全局变量表：发送框 \[var(#name)] 引用、自动应答捕获写入 / 回复回填
  const [variables, setVariables] = useState<Variable[]>([]);
  const variablesRef = useRef<Variable[]>([]);
  variablesRef.current = variables;
  const replyCounterRef = useRef(0); // 内置变量 sys_counter（仅自动应答上下文递增）
  // 虚拟串口桥：规则随配置持久化，运行态（事件流 / 状态）只在本轮内存里
  const [virtualPorts, setVirtualPorts] = useState<VirtualPortRule[]>([]);
  const virtualPortsRef = useRef<VirtualPortRule[]>([]);
  virtualPortsRef.current = virtualPorts;
  const [vspEvents, setVspEvents] = useState<VspEvent[]>([]);
  const [vspStatus, setVspStatus] = useState<VspStatus[]>([]);
  const vspRestoredRef = useRef<Set<string>>(new Set());
  // TCP 服务端：在线客户端列表 + 当前下发目标（空串 = 广播）
  const [peers, setPeers] = useState<Record<string, string[]>>({});
  const [targets, setTargets] = useState<Record<string, string>>({});
  const manualCloseRef = useRef<Set<string>>(new Set());
  const reconnectTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const reconnectAttemptsRef = useRef<Map<string, number>>(new Map());
  // 结果先累积在 ref 里再节流刷新，避免高速扫描时每条都触发一次全树重渲染
  const sweepResultsRef = useRef<SweepResult[]>([]);
  const clearSweepResults = useCallback(() => {
    sweepResultsRef.current = [];
    setSweepResults([]);
  }, []);

  // ── 运行错误 / 崩溃日志 ──────────────────────────────────────────────
  // 日志正文由主进程集中落盘；渲染端只持有「上次异常退出提示」与「有新日志」信号，
  // 抽屉打开时自行 appLogList() 拉快照，避免渲染端缓存一份可能过期/重复的日志。
  const [crashNotice, setCrashNotice] = useState<CrashNotice | null>(null);
  const [appLogUnread, setAppLogUnread] = useState(0);
  const [appLogVersion, setAppLogVersion] = useState(0);
  const dismissCrashNotice = useCallback(() => setCrashNotice(null), []);
  const clearAppLogUnread = useCallback(() => setAppLogUnread(0), []);
  const refreshAppLog = useCallback(() => setAppLogVersion((v) => v + 1), []);
  // 流水号在 ref 中推进，避免批量循环里 setState 异步导致连续读到旧值
  const envelopeRef = useRef<EnvelopePlan[]>([]);
  envelopeRef.current = envelopePlans;
  const counterRef = useRef<Map<string, number>>(new Map());

  // 配置是否已从磁盘加载完成（加载完成前不触发自动保存，避免覆盖刚读出的文件）
  const loadedRef = useRef(false);

  // onData 中读取规则/冷却，避免为每条规则变化重新订阅 IPC
  const autoRulesRef = useRef<AutoReplyRule[]>(autoReplyRules);
  autoRulesRef.current = autoReplyRules;
  const autoCooldownRef = useRef(autoReplyCooldownMs);
  autoCooldownRef.current = autoReplyCooldownMs;
  const frameTimeoutRef = useRef(autoFrameTimeoutMs);
  frameTimeoutRef.current = autoFrameTimeoutMs;
  // 抑制按规则独立：key = ruleId|sessionId，避免一条规则应答抑制其他规则
  const lastAutoReplyAtRef = useRef<Map<string, number>>(new Map());
  const compiledPatternsRef = useRef<Map<string, { tokens?: MatchToken[]; error?: string }>>(new Map());

  // 流式拼帧：每会话一个接收缓冲 + 静默超时计时器
  const frameBufRef = useRef<Map<string, number[]>>(new Map());
  const frameTimerRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const MAX_FRAME_BUF = 8192;

  const dataRef = useRef<Map<string, LogLine[]>>(new Map());
  const bytesRef = useRef<Map<string, { rx: number; tx: number }>>(new Map());
  const pendingRef = useRef<{ id: string; line: LogLine }[]>([]);
  const rafRef = useRef<number | null>(null);
  const sessionsRef = useRef<Session[]>([]);
  sessionsRef.current = sessions;
  const openedAtRef = useRef<Map<string, number>>(new Map());

  /**
   * 创建并选中一个会话。addSession 与「启动时自动新建会话」共用同一入口，
   * 保证两条路径的命名、数据缓冲初始化、状态文案完全一致。
   */
  const createSession = useCallback(
    (kind: SessionKind, config?: Session['config'], countBase?: number): Session => {
      const id = nextId();
      const count = countBase ?? sessionsRef.current.filter((s) => s.kind === kind).length + 1;
      const session: Session = {
        id,
        kind,
        name: `${tr(KIND_LABEL[kind])} ${count}`,
        // 从模板复制时深拷贝，避免新会话与已保存会话共享同一个 config 对象
        config: config ? (JSON.parse(JSON.stringify(config)) as Session['config']) : defaultConfig(kind),
        status: 'idle',
        statusText: tr('未连接'),
        rxBytes: 0,
        txBytes: 0,
      };
      dataRef.current.set(id, []);
      bytesRef.current.set(id, { rx: 0, tx: 0 });
      setSessions((prev) => [...prev, session]);
      setActiveId(id);
      if (kind === 'serial') {
        void window.api.listSerialPorts().then(setPorts).catch(() => setPorts([]));
      }
      return session;
    },
    []
  );

  const flush = useCallback(() => {
    rafRef.current = null;
    const pending = pendingRef.current;
    if (pending.length === 0) return;
    pendingRef.current = [];
    const added: Record<string, { rx: number; tx: number }> = {};
    for (const { id, line } of pending) {
      let arr = dataRef.current.get(id);
      if (!arr) {
        arr = [];
        dataRef.current.set(id, arr);
      }
      arr.push(line);
      if (arr.length > MAX_LINES) arr.splice(0, arr.length - MAX_LINES);
      const len = base64ToBytes(line.b64).length;
      const b = added[id] || (added[id] = { rx: 0, tx: 0 });
      if (line.dir === 'rx') b.rx += len;
      else if (line.dir === 'tx') b.tx += len;
    }
    setSessions((prev) =>
      prev.map((s) => {
        const a = added[s.id];
        if (!a) return s;
        const cur = bytesRef.current.get(s.id) || { rx: 0, tx: 0 };
        const next = { rx: cur.rx + a.rx, tx: cur.tx + a.tx };
        bytesRef.current.set(s.id, next);
        return s;
      })
    );
    setLinesVersion((v) => v + 1);
  }, []);

  const scheduleFlush = useCallback(() => {
    if (rafRef.current == null) {
      rafRef.current = requestAnimationFrame(flush);
    }
  }, [flush]);

  const pushLine = useCallback(
    (id: string, dir: LogLine['dir'], b64: string, peer?: string, ts = Date.now()) => {
      pendingRef.current.push({ id, line: { key: `${id}_${ts}_${Math.random().toString(36).slice(2, 7)}`, ts, dir, peer, b64 } });
      scheduleFlush();
    },
    [scheduleFlush]
  );

  const pushMonitor = useCallback((e: MonitorEvent) => {
    setMonitorLog((prev) => {
      const next = prev.length >= 500 ? prev.slice(prev.length - 499) : prev.slice();
      next.push(e);
      return next;
    });
  }, []);

  // ---------- 全局变量表 ----------
  /** 发送 / 回复模板可用的字节字典：用户变量 + 内置 sys_ts（当前毫秒时间戳）。 */
  const variableBytes = useCallback((): Record<string, Uint8Array> => ({
    ...variableBytesMap(variablesRef.current),
    sys_ts: new TextEncoder().encode(String(Date.now())),
  }), []);

  const addVariable = useCallback((v: Omit<Variable, 'id' | 'updatedAt'>): Variable => {
    const next: Variable = { ...v, id: makeVariableId(), updatedAt: Date.now() };
    setVariables((prev) => upsertVariable(prev, next));
    return next;
  }, []);

  const updateVariable = useCallback((v: Variable) => {
    setVariables((prev) => upsertVariable(prev, { ...v, updatedAt: Date.now() }));
  }, []);

  const deleteVariable = useCallback((id: string) => {
    setVariables((prev) => removeVariableFromList(prev, id));
  }, []);

  const replaceVariables = useCallback((list: Variable[]) => {
    setVariables(normalizeVariables(list));
  }, []);

  // ---------- 虚拟串口桥 ----------
  /** 保存规则；返回冲突码（空串表示成功），UI 负责映射成可读提示。 */
  const upsertVspRule = useCallback((rule: VirtualPortRule): string => {
    const others = virtualPortsRef.current.filter((r) => r.id !== rule.id);
    const code = checkVspConflict(others, rule);
    if (code) return code;
    setVirtualPorts((prev) => {
      const idx = prev.findIndex((r) => r.id === rule.id);
      return normalizeVirtualPorts(idx < 0
        ? [...prev, rule]
        : prev.map((r) => (r.id === rule.id ? rule : r)));
    });
    return '';
  }, []);

  const deleteVspRule = useCallback((id: string) => {
    void window.api.vspStop(id).catch(() => {});
    vspRestoredRef.current.delete(id);
    setVirtualPorts((prev) => prev.filter((r) => r.id !== id));
    setVspStatus((prev) => prev.filter((s) => s.ruleId !== id));
  }, []);

  /** 启停：规则 enabled 状态随配置持久化，主进程实例只存在于运行期。 */
  const setVspEnabled = useCallback(async (id: string, on: boolean): Promise<{ ok: boolean; message?: string }> => {
    const r = virtualPortsRef.current.find((x) => x.id === id);
    if (!r) return { ok: false, message: tr('映射规则不存在') };
    if (!on) {
      await window.api.vspStop(id);
      setVirtualPorts((prev) => prev.map((x) => (x.id === id ? { ...x, enabled: false } : x)));
      setVspStatus((prev) => prev.filter((s) => s.ruleId !== id));
      return { ok: true };
    }
    const res = await window.api.vspStart({ ...r, enabled: true });
    if (res.ok) {
      vspRestoredRef.current.add(id);
      setVirtualPorts((prev) => prev.map((x) => (x.id === id ? { ...x, enabled: true } : x)));
    }
    return res;
  }, []);

  const setVspSignals = useCallback(
    (ruleId: string, patch: Partial<Record<'rts' | 'dtr' | 'brk', boolean>>) =>
      window.api.vspSetSignals(ruleId, patch),
    [],
  );

  const clearVspEvents = useCallback(() => setVspEvents([]), []);

  /**
   * 会话 open 后自动重建「上一轮仍在运行」的桥接映射。
   * 配置恢复 / 快照导入只写规则不启动；主进程 vspStart 也会拒绝未 open 的会话，
   * 两处共同保证「会话未 open 时不自动启动桥接」。vspRestoredRef 防重复启动。
   */
  useEffect(() => {
    const openIds = new Set(sessions.filter((s) => s.status === 'open').map((s) => s.id));
    for (const r of virtualPorts) {
      if (!r.enabled || !openIds.has(r.sessionId)) continue;
      if (vspRestoredRef.current.has(r.id)) continue;
      vspRestoredRef.current.add(r.id);
      void window.api.vspStart(r).catch(() => {});
    }
  }, [sessions, virtualPorts]);

  const pushAutoLog = useCallback(
    (sessionName: string, ruleName: string, ok: boolean, message: string) => {
      setAutoReplyLog((prev) => {
        const next = prev.slice(-99);
        next.push({ ts: Date.now(), sessionName, ruleName, ok, message });
        return next;
      });
    },
    []
  );

  // 接收模式编译缓存：同一规则重复收到报文时不重复解析；编译失败也缓存，避免逐帧刷错误日志
  const getCompiledMatch = useCallback((rule: AutoReplyRule): MatchToken[] | null => {
    const key = `${rule.id}|${rule.matchMode}|${rule.match}`;
    const cached = compiledPatternsRef.current.get(key);
    if (cached) return cached.tokens || null;
    try {
      const tokens = compileMatchPattern(rule.match, rule.matchMode);
      compiledPatternsRef.current.set(key, { tokens });
      return tokens;
    } catch (e: any) {
      compiledPatternsRef.current.set(key, { error: e?.message || String(e) });
      // 每个 key 只报一次（失败结果已缓存），不会逐帧刷屏
      reportRendererError(tr('自动应答规则编译失败：{msg}', { msg: e?.message || String(e) }), {
        level: 'warn', context: rule.name, stack: e?.stack,
      });
      return null;
    }
  }, []);

  /**
   * 从会话缓冲区消费一帧并按规则顺序回复。
   * - 按规则声明顺序取首条命中（与 UI 列表顺序一致，语义清晰）；命中帧连同前导噪声一并消费。
   * - 抑制窗口按「规则 + 会话」独立计算——一条规则刚应答过，不影响其他规则对该会话的响应。
   * - 返回 true 表示消费了一帧且缓冲区仍有剩余（供背靠背多帧循环）。
   */
  const tryConsumeFrame = useCallback(
    (sessionId: string): boolean => {
      const buf = frameBufRef.current.get(sessionId);
      if (!buf || !buf.length) return false;
      const data = Uint8Array.from(buf);
      const now = Date.now();
      const sessionName = sessionsRef.current.find((s) => s.id === sessionId)?.name || sessionId;

      for (const rule of autoRulesRef.current) {
        if (!rule.enabled) continue;
        if (rule.sessionIds.length && !rule.sessionIds.includes(sessionId)) continue;
        const cdKey = `${rule.id}|${sessionId}`;
        if (now - (lastAutoReplyAtRef.current.get(cdKey) || 0) < autoCooldownRef.current) continue;
        try {
          let frameVars: Record<string, Uint8Array> = {};
          // JSON 规则把整帧视为一个 HTTP 响应；字节模式规则按匹配窗口消费（含前导噪声）
          let consumedThrough = data.length;

          if (rule.matchKind === 'json') {
            // JSON 规则：剥离 HTTP 头后按字段路径判定，不要求整帧精确消耗。
            const jr = evalJsonRule(data, {
              stripHttp: rule.jsonStripHttp !== false,
              waitComplete: true,
              path: rule.jsonPath || '$',
              expect: rule.jsonExpect || '',
              bindings: rule.jsonBindings || [],
            });
            if (!jr.matched) continue;
            frameVars = jr.vars;
            if (Object.keys(jr.values).length) {
              setVariables((prev) => mergeJsonBindings(prev, jr.values));
            }
          } else {
            const tokens = getCompiledMatch(rule);
            if (!tokens) continue; // 模式非法：UI 保存时已校验，此处静默跳过
            const probe = probeBuffer(tokens, data);
            if (!probe.match) continue;
            consumedThrough = probe.match.offset + probe.match.consumed;
            frameVars = probe.match.vars;
            // 帧内捕获可按规则开关写入全局变量表，供后续报文 / 发送框引用。
            if (rule.storeVars) {
              setVariables((prev) => mergeCapturedVariables(prev, frameVars, true));
            }
          }

          // 内置变量只在自动应答上下文提供；优先级：本次捕获 / JSON 绑定 > 内置 > 全局表。
          const builtin: Record<string, Uint8Array> = {
            sys_ts: new TextEncoder().encode(String(now)),
            sys_counter: new TextEncoder().encode(String(++replyCounterRef.current)),
            sys_rx: new TextEncoder().encode(bufferToHex(data).replace(/\s+/g, '')),
          };
          const mergedVars: Record<string, Uint8Array> = {
            ...variableBytesMap(variablesRef.current),
            ...builtin,
            ...frameVars,
          };
          const reply = buildReply(rule.reply, rule.replyMode, mergedVars);
          lastAutoReplyAtRef.current.set(cdKey, now);
          void window.api
            .send(sessionId, bytesToBase64(reply))
            .then((res) => {
              pushAutoLog(
                sessionName,
                rule.name,
                !!res.ok,
                res.ok
                  ? tr('已回复 {n} 字节', { n: reply.length })
                  : tr('回复失败：{msg}', { msg: res.message || tr('未知错误') })
              );
              if (!res.ok) {
                pushLine(
                  sessionId,
                  'sys',
                  sysLine(tr('[自动应答失败] {rule}：{msg}', { rule: rule.name, msg: res.message || '' }))
                );
              }
            })
            .catch((err: any) => {
              const msg = String(err?.message || err);
              pushAutoLog(sessionName, rule.name, false, msg);
              reportRendererError(tr('自动应答回复失败：{msg}', { msg }), {
                level: 'error', sessionId, stack: err?.stack, context: rule.name,
              });
            });

          const rest = buf.slice(consumedThrough);
          if (rest.length) frameBufRef.current.set(sessionId, rest);
          else frameBufRef.current.delete(sessionId);
          return rest.length > 0;
        } catch (err: any) {
          const msg = err?.message || String(err);
          pushAutoLog(sessionName, rule.name, false, tr('规则执行错误：{msg}', { msg }));
          pushLine(
            sessionId,
            'sys',
            sysLine(tr('[自动应答规则错误] {rule}：{msg}', { rule: rule.name, msg }))
          );
          reportRendererError(tr('规则执行错误：{msg}', { msg }), {
            level: 'error', sessionId, stack: err?.stack, context: rule.name,
          });
        }
      }
      return false;
    },
    [getCompiledMatch, pushAutoLog, pushLine]
  );

  // ── 断线自动重连 / 热插拔自动重开 ──────────────────────────────────
  // 放在渲染端统一调度：串口 / TCP / UDP 共用一套退避逻辑，MQTT 交给客户端库自身重连，
  // 避免主进程里每种连接各写一遍、也避免两层重连互相打架。
  const clearReconnect = useCallback((id: string) => {
    const t = reconnectTimersRef.current.get(id);
    if (t) clearTimeout(t);
    reconnectTimersRef.current.delete(id);
    reconnectAttemptsRef.current.delete(id);
  }, []);

  const scheduleReconnect = useCallback((id: string) => {
    if (reconnectTimersRef.current.has(id)) return;
    const s = sessionsRef.current.find((x) => x.id === id);
    if (!s || !s.autoReconnect || s.kind === 'mqtt-client') return;
    const delay = Math.max(200, s.reconnectDelayMs || 2000);
    const attempt = (reconnectAttemptsRef.current.get(id) || 0) + 1;
    reconnectAttemptsRef.current.set(id, attempt);
    setSessions((prev) =>
      prev.map((x) =>
        x.id === id
          ? { ...x, status: 'connecting', statusText: tr('自动重连中…（第 {n} 次）', { n: attempt }) }
          : x
      )
    );
    const timer = setTimeout(() => {
      reconnectTimersRef.current.delete(id);
      const cur = sessionsRef.current.find((x) => x.id === id);
      if (!cur || !cur.autoReconnect || cur.status === 'open') return;
      void window.api.openSession(cur).catch(() => {
        // 失败会经 status=error 再次触发 scheduleReconnect；这里不重复排队
      });
    }, delay);
    reconnectTimersRef.current.set(id, timer);
  }, []);

  const setTarget = useCallback((id: string, peer: string) => {
    setTargets((prev) => ({ ...prev, [id]: peer }));
  }, []);

  const setAutoReconnect = useCallback((id: string, enabled: boolean, delayMs?: number) => {
    setSessions((prev) =>
      prev.map((s) =>
        s.id === id
          ? { ...s, autoReconnect: enabled, reconnectDelayMs: Math.max(200, delayMs ?? s.reconnectDelayMs ?? 2000) }
          : s
      )
    );
    if (!enabled) clearReconnect(id);
  }, [clearReconnect]);

  // 事件监听（全局，按 sessionId 分发）
  useEffect(() => {
    const onData = (e: { sessionId: string; dir: 'rx' | 'tx'; ts: number; b64: string; peer?: string }) => {
      pushLine(e.sessionId, e.dir, e.b64, e.peer, e.ts);

      // 自动应答：仅 RX 触发。数据进会话缓冲，尝试按帧消费；静默超时兜底清空残余。
      if (e.dir !== 'rx') return;
      if (!autoRulesRef.current.some((r) => r.enabled)) return; // 无启用规则，不做缓冲

      const bytes = base64ToBytes(e.b64);
      let buf = frameBufRef.current.get(e.sessionId) || [];
      buf = buf.concat(Array.from(bytes));
      if (buf.length > MAX_FRAME_BUF) buf = buf.slice(buf.length - MAX_FRAME_BUF);
      frameBufRef.current.set(e.sessionId, buf);

      // 有启用规则时，每次 RX 都先把已能匹配出的帧消费掉
      while (tryConsumeFrame(e.sessionId)) {
        /* 背靠背多帧：循环消费直到无完整帧 */
      }

      // 静默超时：窗口内无新数据则丢弃无法匹配的残余（防半帧长期占用缓冲）
      const prev = frameTimerRef.current.get(e.sessionId);
      if (prev) clearTimeout(prev);
      const timer = setTimeout(() => {
        frameTimerRef.current.delete(e.sessionId);
        frameBufRef.current.delete(e.sessionId);
      }, Math.max(10, frameTimeoutRef.current));
      frameTimerRef.current.set(e.sessionId, timer);
    };
    const onStatus = (e: { sessionId: string; status: Session['status']; text: string }) => {
      setSessions((prev) => prev.map((s) => (s.id === e.sessionId ? { ...s, status: e.status, statusText: e.text } : s)));
      const name = sessionsRef.current.find((s) => s.id === e.sessionId)?.name || e.sessionId;
      if (e.status === 'open') {
        openedAtRef.current.set(e.sessionId, Date.now());
        clearReconnect(e.sessionId);
        // 打开成功后同步一次客户端列表（TCP 服务端打开时未必已有 peers 事件）
        void window.api.listPeers(e.sessionId)
          .then((ps) => setPeers((prev) => ({ ...prev, [e.sessionId]: ps })))
          .catch(() => {});
        pushMonitor({
          ts: Date.now(),
          kind: 'open',
          sessionId: e.sessionId,
          sessionName: name,
          text: tr('打开 · {name} · {detail}', { name, detail: e.text }),
        });
      } else if (e.status === 'closed') {
        openedAtRef.current.delete(e.sessionId);
        const manual = manualCloseRef.current.has(e.sessionId);
        manualCloseRef.current.delete(e.sessionId);
        // 会话关闭：清理该会话的拼帧缓冲与计时器，避免残留半帧
        frameBufRef.current.delete(e.sessionId);
        const t = frameTimerRef.current.get(e.sessionId);
        if (t) clearTimeout(t);
        frameTimerRef.current.delete(e.sessionId);
        pushMonitor({
          ts: Date.now(),
          kind: 'close',
          sessionId: e.sessionId,
          sessionName: name,
          text: tr('关闭 · {name} · {detail}', { name, detail: e.text }),
        });
        if (!manual) scheduleReconnect(e.sessionId);
      } else if (e.status === 'error') {
        pushMonitor({
          ts: Date.now(),
          kind: 'error',
          sessionId: e.sessionId,
          sessionName: name,
          text: tr('异常 · {name} · {detail}', { name, detail: e.text }),
        });
        if (!manualCloseRef.current.has(e.sessionId)) scheduleReconnect(e.sessionId);
      }
    };
    const onError = (e: { sessionId: string; message: string }) => {
      pushLine(e.sessionId, 'sys', sysLine(tr('[错误] {msg}', { msg: e.message })));
    };
    const onPeers = (e: PeerEvent) => {
      setPeers((prev) => ({ ...prev, [e.sessionId]: e.peers }));
      // 目标客户端断开后自动退回广播，避免继续往一个不存在的 peer 发送
      setTargets((prev) => {
        const cur = prev[e.sessionId];
        if (cur && !e.peers.includes(cur)) return { ...prev, [e.sessionId]: '' };
        return prev;
      });
    };
    const onMonitor = (e: MonitorEvent) => {
      pushMonitor(e);
      // 串口热插拔：设备重新插入时，自动重开该路径下开启「自动重连」且当前未连接的会话
      if (e.kind === 'device-add' && e.path) {
        const hit = sessionsRef.current.find(
          (s) =>
            s.kind === 'serial' &&
            (s.config as SerialConfig).path === e.path &&
            s.autoReconnect &&
            s.status !== 'open' &&
            s.status !== 'connecting'
        );
        if (hit) {
          clearReconnect(hit.id);
          setSessions((prev) =>
            prev.map((s) => (s.id === hit.id ? { ...s, status: 'connecting', statusText: tr('设备插入，自动重开…') } : s))
          );
          void window.api.openSession(hit).catch(() => {});
        }
      }
    };
    const onVspData = (e: VspEvent) => {
      setVspEvents((prev) => {
        const next = prev.length >= VSP_EVENT_LIMIT ? prev.slice(prev.length - VSP_EVENT_LIMIT + 1) : prev.slice();
        next.push(e);
        return next;
      });
    };
    const onVspStatus = (e: VspStatus) => {
      setVspStatus((prev) => {
        if (!e.running) return prev.filter((s) => s.ruleId !== e.ruleId);
        const idx = prev.findIndex((s) => s.ruleId === e.ruleId);
        return idx < 0 ? [...prev, e] : prev.map((s) => (s.ruleId === e.ruleId ? e : s));
      });
    };
    window.api.onData(onData);
    window.api.onStatus(onStatus);
    window.api.onError(onError);
    window.api.onMonitor(onMonitor);
    window.api.onPeers(onPeers);
    window.api.onVspData(onVspData);
    window.api.onVspStatus(onVspStatus);
    void window.api.vspList().then(setVspStatus).catch(() => {});
    return () => {
      window.api.offData(onData);
      window.api.offStatus(onStatus);
      window.api.offError(onError);
      window.api.offMonitor(onMonitor);
      window.api.offPeers(onPeers);
      window.api.offVspData(onVspData);
      window.api.offVspStatus(onVspStatus);
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    };
  }, [pushLine, pushMonitor, pushAutoLog, getCompiledMatch, tryConsumeFrame, clearReconnect, scheduleReconnect]);

  // 启动时加载整份配置：优先读取“可执行文件同目录”的配置文件，缺失时回退 localStorage。
  // applyConfigRef 让「工作区快照导入」复用同一套恢复逻辑，避免两套代码逐渐分叉。
  const applyConfigRef = useRef<(cfg: PersistedConfig | null, createDefault?: boolean) => void>(() => {});
  useEffect(() => {
    let cancelled = false;
    const applyConfig = (cfg: PersistedConfig | null, createDefault = true) => {
      if (!cancelled) {
        if (cfg && Array.isArray(cfg.sessions) && cfg.sessions.length) {
          const restored: Session[] = cfg.sessions.map((s) => ({
            id: s.id,
            kind: s.kind,
            name: s.name,
            config: s.config,
            status: 'idle',
            statusText: tr('未连接'),
            rxBytes: 0,
            txBytes: 0,
            autoReconnect: !!s.autoReconnect,
            reconnectDelayMs: Math.max(200, Number(s.reconnectDelayMs) || 2000),
          }));
          setSessions(restored);
          dataRef.current.clear();
          bytesRef.current.clear();
          restored.forEach((s) => {
            dataRef.current.set(s.id, []);
            bytesRef.current.set(s.id, { rx: 0, tx: 0 });
          });
          setActiveId(restored[0].id);
        } else {
          setSessions([]);
          setActiveId(null);
          dataRef.current.clear();
          bytesRef.current.clear();
        }
        const fwd = cfg?.forwardRules ?? readJSON<ForwardRule[]>(FWD_KEY, []);
        if (Array.isArray(fwd)) {
          setForwardRulesState(fwd);
          window.api.setForward(fwd).catch(() => {});
        }
        const q = cfg?.quick ?? readJSON<QuickCommand[]>(QUICK_KEY, []);
        if (Array.isArray(q)) setQuick(q);
        const h = cfg?.history ?? readJSON<string[]>(HISTORY_KEY, []);
        if (Array.isArray(h)) setHistory(h);
        if (cfg?.theme === 'light' || cfg?.theme === 'dark') setTheme(cfg.theme);
        else {
          const t = readJSON<unknown>(THEME_KEY, null);
          if (t === 'light' || t === 'dark') setTheme(t);
        }
        if (Array.isArray(cfg?.autoReplyRules)) setAutoReplyRules(cfg!.autoReplyRules!);
        if (typeof cfg?.autoReplyCooldownMs === 'number') setAutoReplyCooldownMs(cfg.autoReplyCooldownMs);
        if (typeof cfg?.autoFrameTimeoutMs === 'number') setAutoFrameTimeoutMs(cfg.autoFrameTimeoutMs);
        if (Array.isArray(cfg?.batchPlans)) setBatchPlans(cfg.batchPlans);
        if (Array.isArray(cfg?.envelopePlans)) setEnvelopePlans(cfg.envelopePlans!);
        // 窗口置顶：从配置恢复（IPC 设置主进程状态，保证菜单/窗口行为与 UI 一致）
        if (typeof cfg?.alwaysOnTop === 'boolean') {
          setAlwaysOnTopState(cfg.alwaysOnTop);
          window.api.setAlwaysOnTop(cfg.alwaysOnTop).catch(() => {});
        } else {
          window.api.isAlwaysOnTop().then(setAlwaysOnTopState).catch(() => {});
        }
        // 界面语言：必须在生成任何运行时文案之前设置，主进程也要同步
        const lang: Locale = cfg?.locale === 'en' ? 'en' : 'zh';
        setLocaleState(lang);
        setGlobalLang(lang);
        window.api.setLocale(lang).catch(() => {});
        if (cfg?.autoStart) {
          setAutoStartState({
            enabled: !!cfg.autoStart.enabled,
            kind: cfg.autoStart.kind,
            autoConnect: !!cfg.autoStart.autoConnect,
            templateId: cfg.autoStart.templateId || '',
          });
        }
        if (Array.isArray(cfg?.sweepPlans)) setSweepPlans(cfg.sweepPlans!);
        if (typeof cfg?.frameGapMs === 'number') setFrameGapMs(Math.max(0, cfg.frameGapMs));
        // 解析模板：优先用多套自定义模板；旧版单一 dissectDef 草稿自动升级成一套模板
        const loadedPreset = typeof cfg?.dissectPreset === 'string' ? cfg.dissectPreset : 'custom';
        const legacyDef = typeof cfg?.dissectDef === 'string' ? cfg.dissectDef : '';
        const plans = normalizeDissectPlans(cfg?.dissectPlans);
        let activeId = typeof cfg?.activeDissectId === 'string' ? cfg.activeDissectId : '';
        if (!plans.length && legacyDef.trim()) {
          const migrated = migrateLegacyDissect(plans, legacyDef, loadedPreset, tr('自定义'));
          plans.push(...migrated.plans);
          activeId = migrated.activeId;
        }
        if (!plans.some((p) => p.id === activeId)) activeId = '';
        const chosen = plans.find((p) => p.id === activeId);
        setDissectPlans(plans);
        setActiveDissectId(activeId);
        setDissectPreset(loadedPreset);
        setDissectDef(chosen ? chosen.text : legacyDef || presetText(loadedPreset));
        if (typeof cfg?.sidebarCollapsed === 'boolean') setSidebarCollapsed(cfg.sidebarCollapsed);
        // 全局变量表：旧配置无此字段时得到空表；导入快照同样走这里
        setVariables(normalizeVariables(cfg?.variables));
        // 虚拟串口桥：主进程实例不持久化。配置恢复 / 快照导入只恢复规则、不启动——
        // 此刻会话全部处于关闭态，启动会被主进程的前置校验拒绝。
        // 由下方 effect 在会话真正 open 后按 enabled 规则自动重建。
        setVirtualPorts(normalizeVirtualPorts(cfg?.virtualPorts));
        vspRestoredRef.current.clear();
        void window.api.vspStopAll().catch(() => {});

        // 启动时自动新建默认会话（在语言就绪之后，保证名称/状态文案正确）
        const as = cfg?.autoStart;
        if (createDefault && as?.enabled) {
          const validKinds: SessionKind[] = ['serial', 'tcp-client', 'tcp-server', 'udp', 'mqtt-client'];
          const kind: SessionKind = validKinds.includes(as.kind) ? as.kind : 'serial';
          const restored = (cfg?.sessions || []).filter((s) => s && s.kind);
          const template = as.templateId ? restored.find((s) => s.id === as.templateId) : undefined;
          const sameKindCount = restored.filter((s) => s.kind === kind).length + 1;
          const created = createSession(kind, template?.config, sameKindCount);
          if (as.autoConnect) {
            void window.api.openSession(created).then((res) => {
              if (!res.ok) {
                pushLine(
                  created.id,
                  'sys',
                  sysLine(tr('[自动连接失败] {msg}', { msg: res.message || '' }))
                );
              }
            });
          }
        }
      }
      loadedRef.current = true;
    };
    applyConfigRef.current = applyConfig;
    (async () => {
      try {
        const cfg = await window.api.loadConfig();
        applyConfig(cfg);
      } catch (err: any) {
        reportRendererError(tr('配置读取失败：{msg}', { msg: err?.message || String(err) }), {
          level: 'warn', stack: err?.stack,
        });
        applyConfig(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // 启动即取走「上次异常退出」提示（主进程只返回一次）；同时订阅实时日志推送，
  // 用版本号通知抽屉重新拉快照、用未读计数点亮顶栏红点。
  useEffect(() => {
    let cancelled = false;
    void window.api.appLogTakeCrashNotice()
      .then((n) => { if (!cancelled && n) setCrashNotice(n); })
      .catch(() => {});
    // 主进程已做 2s 同类合并，这里再对刷新信号做 200ms 节流，避免突发错误反复读盘
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onAppLog = (e: AppLogEntry) => {
      if (e && e.level !== 'warn') setAppLogUnread((v) => Math.min(v + 1, 99));
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setAppLogVersion((v) => v + 1), 200);
    };
    window.api.onAppLog(onAppLog);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      window.api.offAppLog(onAppLog);
    };
  }, []);

  // 当前配置的唯一组装入口：自动落盘与「导出工作区」共用，避免两处字段不一致。
  const buildConfig = useCallback((): PersistedConfig => ({
    version: 1,
    sessions: sessions.map((s) => ({
      id: s.id,
      kind: s.kind,
      name: s.name,
      config: s.config,
      autoReconnect: !!s.autoReconnect,
      reconnectDelayMs: s.reconnectDelayMs || 2000,
    })),
    forwardRules,
    quick,
    history,
    theme,
    batchPlans,
    autoReplyRules,
    autoReplyCooldownMs,
    autoFrameTimeoutMs,
    envelopePlans,
    alwaysOnTop,
    locale,
    autoStart,
    sweepPlans,
    frameGapMs,
    dissectDef,
    dissectPreset,
    dissectPlans,
    activeDissectId,
    sidebarCollapsed,
    // persist=false 的变量只在本轮运行期有效，不写进配置文件
    variables: variables.filter((v) => v.persist),
    virtualPorts,
  }), [sessions, forwardRules, quick, history, theme, batchPlans, autoReplyRules, autoReplyCooldownMs, autoFrameTimeoutMs, envelopePlans, alwaysOnTop, locale, autoStart, sweepPlans, frameGapMs, dissectDef, dissectPreset, dissectPlans, activeDissectId, sidebarCollapsed, variables, virtualPorts]);

  // 任何配置变化后，防抖落盘到配置文件（同时镜像到 localStorage 作为兜底）
  useEffect(() => {
    if (!loadedRef.current) return;
    const handle = setTimeout(() => {
      const cfg = buildConfig();
      void window.api.saveConfig(cfg).catch((err: any) => {
        // 主进程 saveConfig 内部已记录写盘失败原因；这里只补 IPC 通道异常
        reportRendererError(tr('配置保存失败：{msg}', { msg: err?.message || String(err) }), {
          level: 'warn', stack: err?.stack,
        });
      });
      try {
        localStorage.setItem(FWD_KEY, JSON.stringify(forwardRules));
        localStorage.setItem(QUICK_KEY, JSON.stringify(quick));
        localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
        localStorage.setItem(THEME_KEY, theme);
      } catch {
        /* ignore */
      }
    }, 300);
    return () => clearTimeout(handle);
  }, [buildConfig]);

  // ── 工作区快照：导出 / 导入 ────────────────────────────────────────
  const exportWorkspaceFile = useCallback(
    async (includeSecrets: boolean) => {
      const text = exportWorkspace(buildConfig(), includeSecrets);
      const name = `commbridge-workspace-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
      return window.api.saveLog(bytesToBase64(new TextEncoder().encode(text)), name);
    },
    [buildConfig]
  );

  const importWorkspaceFile = useCallback(async () => {
    const picked = await window.api.pickFile('workspace');
    if (!picked) return { ok: false, cancelled: true } as const;
    let text: string;
    try {
      text = await window.api.readTextFile(picked.path);
    } catch (err: any) {
      return { ok: false, error: 'READ_FAILED', message: err?.message || String(err) } as const;
    }
    const res = parseWorkspace(text);
    if (!res.ok || !res.config) return { ok: false, error: res.error || 'BAD_CONFIG' } as const;
    // 先关掉所有已打开的连接，避免旧连接继续向已删除会话写入数据
    for (const s of sessionsRef.current) {
      if (s.status === 'open' || s.status === 'connecting') {
        await window.api.closeSession(s.id).catch(() => {});
      }
    }
    applyConfigRef.current(res.config, false);
    return {
      ok: true,
      path: picked.path,
      sessions: res.sessions,
      secretsOmitted: res.secretsOmitted,
      warnings: res.warnings,
    } as const;
  }, []);

  const refreshPorts = useCallback(async () => {
    try {
      const list = await window.api.listSerialPorts();
      setPorts(list);
    } catch (err: any) {
      setPorts([]);
      reportRendererError(tr('串口枚举失败：{msg}', { msg: err?.message || String(err) }), {
        level: 'warn', stack: err?.stack,
      });
    }
  }, []);

  const addSession = useCallback((kind: SessionKind) => createSession(kind), [createSession]);

  const updateSession = useCallback((id: string, patch: Partial<Session>) => {
    setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  }, []);

  const updateConfig = useCallback((id: string, patch: Partial<SerialConfig> | Partial<NetConfig> | Partial<MqttConfig>) => {
    setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, config: { ...s.config, ...patch } as any } : s)));
  }, []);

  const openSession = useCallback(
    async (id: string) => {
      const s = sessionsRef.current.find((x) => x.id === id);
      if (!s) return;
      manualCloseRef.current.delete(s.id);
      clearReconnect(s.id);
      updateSession(id, { status: 'connecting', statusText: tr('连接中…') });
      try {
        const res = await window.api.openSession(s);
        if (!res.ok) {
          const msg = res.message || '';
          pushLine(id, 'sys', sysLine(tr('[连接失败] {msg}', { msg })));
          updateSession(id, { status: 'error', statusText: tr('失败：{msg}', { msg }) });
          // 连接层主进程已记录底层错误；这里补一条「打开会话被拒」的渲染端留档
          reportRendererError(tr('[连接失败] {msg}', { msg }), { level: 'error', sessionId: id });
        }
      } catch (err: any) {
        const msg = err?.message || String(err);
        updateSession(id, { status: 'error', statusText: tr('失败：{msg}', { msg }) });
        reportRendererError(tr('[连接失败] {msg}', { msg }), {
          level: 'error', sessionId: id, stack: err?.stack,
        });
      }
    },
    [updateSession, pushLine, clearReconnect]
  );

  const closeSession = useCallback(
    async (id: string) => {
      // 标记为人工断开：否则 onStatus(closed) 会把「自动重连」当成掉线重新拉起
      manualCloseRef.current.add(id);
      clearReconnect(id);
      await window.api.closeSession(id);
      updateSession(id, { status: 'closed', statusText: tr('已断开') });
    },
    [updateSession, clearReconnect]
  );

  const sendData = useCallback(
    async (id: string, b64: string, peer?: string) => {
      try {
        const res = await window.api.send(id, b64, peer);
        if (!res.ok) {
          const msg = res.message || '';
          pushLine(id, 'sys', sysLine(tr('[发送失败] {msg}', { msg })));
          reportRendererError(tr('[发送失败] {msg}', { msg }), { level: 'error', sessionId: id });
        }
        return res;
      } catch (err: any) {
        const msg = err?.message || String(err);
        reportRendererError(tr('[发送失败] {msg}', { msg }), {
          level: 'error', sessionId: id, stack: err?.stack,
        });
        return { ok: false, message: msg };
      }
    },
    [pushLine]
  );

  const setLocale = useCallback((next: Locale) => {
    const lang: Locale = next === 'en' ? 'en' : 'zh';
    setLocaleState(lang);
    setGlobalLang(lang);
    window.api.setLocale(lang).catch(() => {});
  }, []);

  const setAutoStart = useCallback((patch: Partial<AutoStartConfig>) => {
    setAutoStartState((prev) => ({ ...prev, ...patch }));
  }, []);

  const setSignals = useCallback((id: string, rts: boolean, dtr: boolean) => window.api.setSignals(id, rts, dtr), []);

  const setForwardRules = useCallback((rules: ForwardRule[]) => {
    setForwardRulesState(rules);
    try {
      localStorage.setItem(FWD_KEY, JSON.stringify(rules));
    } catch {
      /* ignore */
    }
    window.api.setForward(rules).catch(() => {});
  }, []);

  const getOpenedAt = useCallback((id: string) => openedAtRef.current.get(id) || null, []);

  const clearData = useCallback((id: string) => {
    dataRef.current.set(id, []);
    bytesRef.current.set(id, { rx: 0, tx: 0 });
    setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, rxBytes: 0, txBytes: 0 } : s)));
    setLinesVersion((v) => v + 1);
  }, []);

  const removeSession = useCallback(
    async (id: string) => {
      await window.api.closeSession(id).catch(() => {});
      dataRef.current.delete(id);
      bytesRef.current.delete(id);
      setSessions((prev) => {
        const next = prev.filter((s) => s.id !== id);
        if (activeId === id) setActiveId(next[0]?.id || null);
        return next;
      });
      setLinesVersion((v) => v + 1);
    },
    [activeId]
  );

  const getLines = useCallback((id: string) => dataRef.current.get(id) || [], []);

  /** 供录制回放 / 调试工具向数据视图注入一行（不走连接层，不影响真实收发字节统计方向）。 */
  const injectLine = useCallback(
    (id: string, dir: LogLine['dir'], b64: string, peer?: string, ts = Date.now()) => {
      pushLine(id, dir, b64, peer, ts);
    },
    [pushLine]
  );

  const getBytes = useCallback((id: string) => bytesRef.current.get(id) || { rx: 0, tx: 0 }, []);

  // 快捷指令：新增 / 修改（别名或内容）/ 删除
  const addQuick = useCallback((item: QuickCommand) => {
    setQuick((prev) => [...prev, item]);
  }, []);
  const updateQuick = useCallback((index: number, patch: Partial<QuickCommand>) => {
    setQuick((prev) => prev.map((q, i) => (i === index ? { ...q, ...patch } : q)));
  }, []);
  const removeQuick = useCallback((index: number) => {
    setQuick((prev) => prev.filter((_, i) => i !== index));
  }, []);

  // 历史：新增（去重）/ 删除
  const addHistory = useCallback((text: string) => {
    setHistory((prev) => [text, ...prev.filter((x) => x !== text)].slice(0, 30));
  }, []);
  const removeHistory = useCallback((index: number) => {
    setHistory((prev) => prev.filter((_, i) => i !== index));
  }, []);

  // ---------- 批量发送引擎 ----------
  const batchCancelRef = useRef(false);
  // ── 帧封装（自定义附加位）───────────────────────────────────────────
  /**
   * 把正文套进当前启用的帧封装方案。
   * source='manual' 用于输入框 / 快捷指令 / 定时发送；source='batch' 用于批量发送。
   * 自动应答的回复不经过这里（避免把回复帧再次封装导致环回误匹配）。
   */
  const applyEnvelope = useCallback((body: Uint8Array, source: 'manual' | 'batch' = 'manual'): Uint8Array => {
    const plans = envelopeRef.current;
    const plan = plans.find((p) => p.enabled);
    if (!plan || (source === 'batch' && plan.scope !== 'all')) return body;
    try {
      const current = counterRef.current.get(plan.id) ?? plan.counter ?? 0;
      const result = buildFrame(body, plan, { counter: current });
      if (result.counter !== current) {
        counterRef.current.set(plan.id, result.counter);
        // 流水号随配置持久化（防抖落盘），但不在每次发送时强制重渲染整个面板
        setEnvelopePlans((prev) => prev.map((p) => (p.id === plan.id ? { ...p, counter: result.counter } : p)));
      }
      setEnvelopeError('');
      return result.bytes;
    } catch (err: any) {
      // 封装失败时退回原始正文，并把原因回传给发送面板提示，避免静默发出错误帧
      const msg = err?.message || String(err);
      setEnvelopeError(tr('帧封装失败：{msg}', { msg }));
      reportRendererError(tr('帧封装失败：{msg}', { msg }), {
        level: 'error', stack: err?.stack, context: plan.name,
      });
      return body;
    }
  }, []);

  const setActiveEnvelope = useCallback((id: string | null) => {
    setEnvelopePlans((prev) => prev.map((p) => ({ ...p, enabled: id !== null && p.id === id })));
  }, []);

  const resetEnvelopeCounter = useCallback((id: string) => {
    setEnvelopePlans((prev) => prev.map((p) => (p.id === id ? { ...p, counter: p.segments.find((s) => s.kind === 'counter')?.counterStart ?? 0 } : p)));
    counterRef.current.delete(id);
  }, []);

  const setAlwaysOnTop = useCallback(async (on: boolean) => {
    try {
      const actual = await window.api.setAlwaysOnTop(on);
      setAlwaysOnTopState(actual);
    } catch {
      /* ignore */
    }
  }, []);

  const batchRunningRef = useRef(false);
  const batchWakeRef = useRef<(() => void) | null>(null);

  const batchWait = useCallback((ms: number): Promise<void> => {
    if (ms <= 0) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        batchWakeRef.current = null;
        resolve();
      }, ms);
      batchWakeRef.current = () => {
        clearTimeout(timer);
        batchWakeRef.current = null;
        resolve();
      };
    });
  }, []);

  const stopBatch = useCallback(() => {
    batchCancelRef.current = true;
    batchWakeRef.current?.(); // 立刻唤醒 sleep，使停止响应及时
  }, []);

  const startBatch = useCallback(
    async (planId: string, sessionId: string): Promise<{ ok: boolean; message?: string }> => {
      if (batchRunningRef.current) return { ok: false, message: tr('已有批量任务在执行') };
      const plan = batchPlans.find((p) => p.id === planId);
      if (!plan) return { ok: false, message: tr('方案不存在') };
      if (!plan.steps.length) return { ok: false, message: tr('方案没有步骤') };
      const session = sessionsRef.current.find((s) => s.id === sessionId);
      if (!session) return { ok: false, message: tr('目标会话不存在') };
      if (session.status !== 'open') return { ok: false, message: tr('目标会话未打开') };

      batchRunningRef.current = true;
      batchCancelRef.current = false;
      setBatchRunning(true);
      const sessionName = session.name;

      try {
        for (let si = 0; si < plan.steps.length; si++) {
          if (batchCancelRef.current) break;
          const step = plan.steps[si];
          const repeats = Math.max(1, Math.floor(step.repeat) || 1);
          const interval = Math.max(0, Math.floor(step.intervalMs) || 0);
          const delay = Math.max(0, Math.floor(step.delayMs) || 0);

          // 本条命令第一次发送前等待
          if (delay > 0) {
            setBatchProgress(
              tr('({i}/{total}) {name} · 延时 {ms}ms', {
                i: si + 1,
                total: plan.steps.length,
                name: step.name,
                ms: delay,
              })
            );
            await batchWait(delay);
          }
          if (batchCancelRef.current) break;

          let raw: Uint8Array;
          try {
            // 批量步骤也支持 \[var(#name)]：每条发送前取最新变量值
            raw = parseSendInput(step.text, step.mode, variableBytes());
          } catch (err: any) {
            pushLine(
              sessionId,
              'sys',
              sysLine(
                tr('[批量发送] 步骤「{name}」解析失败：{msg}', {
                  name: step.name,
                  msg: err?.message || err,
                })
              )
            );
            continue;
          }

          for (let rep = 0; rep < repeats; rep++) {
            if (batchCancelRef.current) break;
            setBatchProgress(
              tr('({i}/{total}) {name} · 第 {cur}/{all} 次', {
                i: si + 1,
                total: plan.steps.length,
                name: step.name,
                cur: rep + 1,
                all: repeats,
              })
            );
            // 每次重复都重新封装，保证流水号 / 时间戳逐次更新（旧实现只解析一次并重发同一帧）
            const b64 = bytesToBase64(applyEnvelope(raw, 'batch'));
            const res = await window.api.send(sessionId, b64);
            if (!res.ok) {
              pushLine(
                sessionId,
                'sys',
                sysLine(
                  tr('[批量发送] {name} 第 {cur} 次失败：{msg}', {
                    name: step.name,
                    cur: rep + 1,
                    msg: res.message || '',
                  })
                )
              );
            }
            if (rep < repeats - 1 && interval > 0) await batchWait(interval);
          }
        }
        const canceled = batchCancelRef.current;
        setBatchProgress(canceled ? tr('已停止') : tr('完成 · {name}', { name: sessionName }));
        pushLine(
          sessionId,
          'sys',
          sysLine(
            tr('[批量发送] {state}：{name}', {
              state: canceled ? tr('已停止') : tr('已完成'),
              name: plan.name,
            })
          )
        );
        return { ok: true };
      } finally {
        batchRunningRef.current = false;
        setBatchRunning(false);
        batchWakeRef.current = null;
      }
    },
    [batchPlans, batchWait, pushLine, applyEnvelope]
  );

  // ---------- 变量递增扫描发送引擎 ----------
  const sweepRunningRef = useRef(false);
  const sweepCancelRef = useRef(false);
  const sweepWakeRef = useRef<(() => void) | null>(null);

  const sweepWait = useCallback((ms: number): Promise<void> => {
    if (ms <= 0) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        sweepWakeRef.current = null;
        resolve();
      }, ms);
      sweepWakeRef.current = () => {
        clearTimeout(timer);
        sweepWakeRef.current = null;
        resolve();
      };
    });
  }, []);

  const stopSweep = useCallback(() => {
    sweepCancelRef.current = true;
    sweepWakeRef.current?.(); // 立刻唤醒等待，使停止即时生效
  }, []);

  const startSweep = useCallback(
    async (planId: string, sessionId: string): Promise<{ ok: boolean; message?: string }> => {
      if (sweepRunningRef.current) return { ok: false, message: tr('已有扫描任务在执行') };
      const plan = sweepPlans.find((p) => p.id === planId);
      if (!plan) return { ok: false, message: tr('方案不存在') };
      const session = sessionsRef.current.find((s) => s.id === sessionId);
      if (!session) return { ok: false, message: tr('目标会话不存在') };
      if (session.status !== 'open') return { ok: false, message: tr('目标会话未打开') };

      const name = findVarName(plan.text);
      if (!name) return { ok: false, message: tr('模板中缺少变量字段 \\[N:var(#name)]') };
      if (name !== plan.varName) {
        return {
          ok: false,
          message: tr('模板变量名 #{tpl} 与方案设置的 #{plan} 不一致', { tpl: name, plan: plan.varName }),
        };
      }

      let values: number[];
      try {
        values = sweepValues(plan.start, plan.end, plan.step);
      } catch (err: any) {
        return { ok: false, message: err?.message || String(err) };
      }
      const rounds = Math.max(1, Math.min(1000, Math.floor(plan.rounds) || 1));
      if (values.length * rounds > 100000) {
        return { ok: false, message: tr('总发送条数超过 100000，请缩小范围或减少轮次') };
      }
      // 先试渲染一帧，语法 / 校验算法错误在开跑前就报出来
      try {
        renderSweepFrame(plan.text, plan.mode, values[0], name);
      } catch (err: any) {
        return { ok: false, message: err?.message || String(err) };
      }

      sweepRunningRef.current = true;
      sweepCancelRef.current = false;
      setSweepRunning(true);
      try {
        for (let round = 1; round <= rounds; round++) {
          if (sweepCancelRef.current) break;
          if (plan.startDelayMs > 0 && round === 1) {
            setSweepProgress(tr('开始前等待 {ms}ms', { ms: plan.startDelayMs }));
            await sweepWait(plan.startDelayMs);
          }
          for (let i = 0; i < values.length; i++) {
            if (sweepCancelRef.current) break;
            const value = values[i];
            setSweepProgress(
              tr('第 {round}/{rounds} 轮 · {value} ({cur}/{total})', {
                round,
                rounds,
                value: hexValue(value),
                cur: i + 1,
                total: values.length,
              })
            );
            let frame: Uint8Array;
            try {
              // 每条都重新渲染：变量替换后再重算 \[N:calc(...)] 校验
              frame = renderSweepFrame(plan.text, plan.mode, value, name);
            } catch (err: any) {
              const why = tr('[变量扫描] {value} 渲染失败：{msg}', { value: hexValue(value), msg: err?.message || err });
              pushLine(sessionId, 'sys', sysLine(why));
              sweepResultsRef.current.push({
                ts: Date.now(), planId: plan.id, planName: plan.name,
                sessionId, sessionName: session.name, round, index: i + 1, total: values.length,
                value, frameHex: '', ok: false, message: why,
              });
              setSweepResults([...sweepResultsRef.current]);
              break;
            }
            // 记录「实际发出的帧」：含帧封装后的字节，CSV 可与抓包结果直接对照
            const outFrame = applyEnvelope(frame, 'batch');
            const b64 = bytesToBase64(outFrame);
            const res = await window.api.send(sessionId, b64);
            if (!res.ok) {
              pushLine(
                sessionId,
                'sys',
                sysLine(tr('[变量扫描] {value} 发送失败：{msg}', { value: hexValue(value), msg: res.message || '' }))
              );
            }
            sweepResultsRef.current.push({
              ts: Date.now(),
              planId: plan.id,
              planName: plan.name,
              sessionId,
              sessionName: session.name,
              round,
              index: i + 1,
              total: values.length,
              value,
              frameHex: bufferToHex(outFrame),
              ok: !!res.ok,
              message: res.ok ? '' : res.message || '',
            });
            if (sweepResultsRef.current.length > 5000) sweepResultsRef.current.shift();
            // 节流刷新：每 25 条或失败时同步到 UI，避免高速扫描逐条重渲染
            if (!res.ok || sweepResultsRef.current.length % 25 === 0) {
              setSweepResults([...sweepResultsRef.current]);
            }
            if (i < values.length - 1 && plan.delayMs > 0) await sweepWait(plan.delayMs);
          }
        }
        const canceled = sweepCancelRef.current;
        setSweepProgress(canceled ? tr('已停止') : tr('完成 · {name}', { name: plan.name }));
        pushLine(
          sessionId,
          'sys',
          sysLine(tr('[变量扫描] {state}：{name}', { state: canceled ? tr('已停止') : tr('已完成'), name: plan.name }))
        );
        return { ok: true };
      } finally {
        setSweepResults([...sweepResultsRef.current]); // 收尾时把剩余结果一次性刷到 UI
        sweepRunningRef.current = false;
        setSweepRunning(false);
        sweepWakeRef.current = null;
      }
    },
    [sweepPlans, sweepWait, pushLine, applyEnvelope]
  );

  // ── 自定义解析模板：多套保存 + 别名 ─────────────────────────────────
  /** 另存为一套新模板（自动处理别名重名），并立即切换为当前模板 */
  const saveDissectPlan = useCallback((name: string, text: string, fromPreset?: string): string => {
    const id = makeDissectId();
    setDissectPlans((prev) => addDissectPlan(prev, name, text, fromPreset, id).plans);
    setActiveDissectId(id);
    return id;
  }, []);

  /** 覆盖当前模板的正文，或给当前模板改别名 */
  const updateDissectPlan = useCallback(
    (id: string, patch: Partial<Pick<DissectPlan, 'name' | 'text'>>) => {
      setDissectPlans((prev) => patchDissectPlan(prev, id, patch));
    },
    []
  );

  const deleteDissectPlan = useCallback((id: string) => {
    setDissectPlans((prev) => removeDissectPlan(prev, id));
    setActiveDissectId((cur) => (cur === id ? '' : cur));
    setDissectDef((cur) => cur || presetText('custom'));
  }, []);

  /** 选中已保存模板：把它的正文载入工作区 */
  const selectDissectPlan = useCallback((id: string) => {
    const p = dissectPlansRef.current.find((x) => x.id === id);
    if (!p) return;
    setActiveDissectId(id);
    setDissectDef(p.text);
  }, []);

  /** 切回内置预置模板：清空自定义选中态并载入预置正文 */
  const selectDissectPreset = useCallback((id: string) => {
    setActiveDissectId('');
    setDissectPreset(id);
    setDissectDef(presetText(id));
  }, []);

  return {
    sessions,
    activeId,
    setActiveId,
    ports,
    refreshPorts,
    addSession,
    updateSession,
    updateConfig,
    openSession,
    closeSession,
    sendData,
    setSignals,
    clearData,
    removeSession,
    getLines,
    getBytes,
    getOpenedAt,
    forwardRules,
    setForwardRules,
    monitorLog,
    linesVersion,
    quick,
    addQuick,
    updateQuick,
    removeQuick,
    history,
    addHistory,
    removeHistory,
    theme,
    setTheme,
    // 自动应答
    autoReplyRules,
    setAutoReplyRules,
    autoReplyCooldownMs,
    setAutoReplyCooldownMs,
    autoFrameTimeoutMs,
    setAutoFrameTimeoutMs,
    autoReplyLog,
    setAutoReplyLog,
    // 批量发送
    batchPlans,
    setBatchPlans,
    batchRunning,
    batchProgress,
    startBatch,
    stopBatch,
    // 帧封装（自定义附加位）+ 窗口置顶
    envelopePlans,
    setEnvelopePlans,
    envelopeError,
    applyEnvelope,
    setActiveEnvelope,
    resetEnvelopeCounter,
    alwaysOnTop,
    setAlwaysOnTop,
    // 界面语言 / 启动默认会话
    locale,
    setLocale,
    autoStart,
    setAutoStart,
    // 变量递增扫描
    sweepPlans,
    setSweepPlans,
    sweepRunning,
    sweepProgress,
    sweepResults,
    clearSweepResults,
    startSweep,
    stopSweep,
    // 运行错误 / 崩溃日志
    crashNotice,
    dismissCrashNotice,
    appLogUnread,
    clearAppLogUnread,
    appLogVersion,
    refreshAppLog,
    // 数据视图增强 / 工作区快照
    frameGapMs,
    setFrameGapMs,
    dissectDef,
    setDissectDef,
    dissectPreset,
    setDissectPreset,
    dissectPlans,
    activeDissectId,
    saveDissectPlan,
    updateDissectPlan,
    deleteDissectPlan,
    selectDissectPlan,
    selectDissectPreset,
    sidebarCollapsed,
    setSidebarCollapsed,
    exportWorkspaceFile,
    importWorkspaceFile,
    // TCP 服务端定向下发 / 断线自动重连
    peers,
    targets,
    setTarget,
    setAutoReconnect,
    injectLine,
    // 全局变量表（发送引用 / 自动应答联动）
    variables,
    variableBytes,
    addVariable,
    updateVariable,
    deleteVariable,
    replaceVariables,
    // 虚拟串口桥（双后端 / 多会话独立映射）
    virtualPorts,
    vspEvents,
    vspStatus,
    upsertVspRule,
    deleteVspRule,
    setVspEnabled,
    setVspSignals,
    clearVspEvents,
  };
}

export type CommController = ReturnType<typeof useComm>;
