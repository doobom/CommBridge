// 虚拟串口桥：把会话双向映射到「内核驱动端口对」或「内置 TCP + RFC 2217」。
// 不安装 / 不分发任何驱动，只打开用户已创建好的端口；不调用外部 setupc.exe。
import { SerialPort } from 'serialport';
import * as net from 'node:net';
import {
  buildServerNotifyLineState, buildServerNotifyModemState, buildServerResponse,
  buildServerWill, COM_PORT_OPTION, CP, DO, escapeData, LINESTATE_BREAK,
  TelnetParser,
} from '../src/utils/rfc2217';
import {
  EMPTY_VSP_SIGNALS, VSP_PROBE_MAGIC, VSP_SELFTEST_TIMEOUT_MS,
  vspEndpoint, vspStartBlock,
} from '../src/utils/virtualPort';
import { normalizeModemBits } from '../src/utils/serialSignals';
import { tr } from '../src/i18n/strings';
import type { VirtualPortRule, VspEvent, VspSelfTestResult, VspSignals, VspStatus } from '../src/types';

interface Deps {
  /** 原样送往会话底层连接（main.ts 注入 manager.send 并带 vsp 标记） */
  sendToSession: (sessionId: string, b64: string, peer?: string) => Promise<{ ok: boolean; message?: string }>;
  emitData: (e: VspEvent) => void;
  emitStatus: (e: VspStatus) => void;
  logError: (message: string) => void;
  /** 启动 / 自检时判断目标会话底层连接是否可写 */
  isSessionOpen: (sessionId: string) => boolean;
}

type SignalPatch = Partial<Pick<VspSignals, 'rts' | 'dtr' | 'brk'>>;

interface Instance {
  rule: VirtualPortRule;
  signals: VspSignals;
  clients: number;
  message: string;
  limits: string[];
  baudRate: number;
  /** 远端 → 上位机：把字节写进虚拟串口 / TCP 连接 */
  write: (bytes: Buffer) => void;
  /** 信号线手动置位（UI 测试用） */
  applySignals: (patch: SignalPatch) => void;
  stop: () => void;
}

const cloneSignals = (s: VspSignals): VspSignals => ({ ...s });

export class VirtualPortBridge {
  private instances = new Map<string, Instance>();

  constructor(private deps: Deps) {}

  list(): VspStatus[] {
    return [...this.instances.entries()].map(([ruleId, inst]) => this.status(ruleId, inst));
  }

  async start(rule: VirtualPortRule): Promise<{ ok: boolean; message?: string }> {
    // 前置校验：会话未 open 时不允许建立映射，避免上位机字节落进不存在的连接。
    // 所有启动路径（手动启动、编辑后重建、配置恢复）都统一经过这里。
    const block = vspStartBlock(rule, this.deps.isSessionOpen);
    if (block) {
      return {
        ok: false,
        message: block === 'EMPTY_SESSION'
          ? tr('映射未绑定会话，无法启动桥接')
          : tr('会话未连接，请先打开会话再启动桥接'),
      };
    }
    // 同一规则 / 同一会话的旧实例先停掉，避免端口占用与数据串线
    for (const [id, inst] of this.instances) {
      if (id === rule.id || inst.rule.sessionId === rule.sessionId) this.stop(id);
    }
    for (const inst of this.instances.values()) {
      if (inst.rule.backend === 'tcp' && rule.backend === 'tcp' && inst.rule.tcpPort === rule.tcpPort) {
        return { ok: false, message: tr('TCP 端口 {port} 已被其它映射占用', { port: rule.tcpPort }) };
      }
      if (inst.rule.backend === 'com' && rule.backend === 'com' && inst.rule.comPort === rule.comPort) {
        return { ok: false, message: tr('串口 {port} 已被其它映射占用', { port: rule.comPort }) };
      }
    }
    try {
      const inst = rule.backend === 'com' ? await this.createCom(rule) : await this.createTcp(rule);
      this.instances.set(rule.id, inst);
      this.emit(rule.id, inst);
      return { ok: true };
    } catch (e: any) {
      const message = String(e?.message || e);
      this.deps.logError(tr('虚拟串口桥启动失败：{msg}', { msg: message }));
      this.deps.emitStatus({
        ruleId: rule.id, sessionId: rule.sessionId, backend: rule.backend,
        running: false, endpoint: vspEndpoint(rule), message,
        signals: { ...EMPTY_VSP_SIGNALS }, clients: 0, baudRate: rule.baudRate,
        limits: [],
      });
      return { ok: false, message };
    }
  }

  stop(ruleId: string): void {
    const inst = this.instances.get(ruleId);
    if (!inst) return;
    this.instances.delete(ruleId);
    try { inst.stop(); } catch { /* 关闭异常不阻断其它实例 */ }
    this.deps.emitStatus({
      ruleId, sessionId: inst.rule.sessionId, backend: inst.rule.backend,
      running: false, endpoint: vspEndpoint(inst.rule), message: tr('已停止'),
      signals: cloneSignals(inst.signals), clients: 0, baudRate: inst.baudRate,
      limits: inst.limits,
    });
  }

  stopAll(): void {
    for (const id of [...this.instances.keys()]) this.stop(id);
  }

  /** 会话收到远端数据：原样转发给上位机，只在 VSP 面板记一条，不重复写主数据区 */
  onSessionRx(sessionId: string, b64: string): void {
    for (const [ruleId, inst] of this.instances) {
      if (inst.rule.sessionId !== sessionId) continue;
      let bytes: Buffer;
      try { bytes = Buffer.from(b64, 'base64'); } catch { return; }
      if (!bytes.length) return;
      try { inst.write(bytes); } catch (e: any) {
        this.fail(ruleId, inst, String(e?.message || e));
        return;
      }
      this.deps.emitData({ ruleId, sessionId, dir: 'out', ts: Date.now(), b64 });
    }
  }

  async setSignals(ruleId: string, patch: SignalPatch): Promise<void> {
    const inst = this.instances.get(ruleId);
    if (!inst) return;
    inst.applySignals(patch);
    this.emit(ruleId, inst);
  }

  /**
   * 端口对自检：只验证「上位机侧链路」，不向远端会话注入任何探针字节。
   * 真 COM 后端临时打开对端端口、从 CommBridge 端写探针并在对端读回；
   * TCP 后端连接本地端口并等待 IAC WILL 44，验证监听与 RFC2217 协商。
   */
  async selfTest(ruleId: string): Promise<VspSelfTestResult> {
    const inst = this.instances.get(ruleId);
    if (!inst) {
      return {
        ok: false, ruleId, backend: 'tcp', endpoint: '—',
        message: tr('请先启动该映射，自检需要运行中的桥接实例'), checks: [],
      };
    }
    const rule = inst.rule;
    const checks: string[] = [];
    checks.push(this.deps.isSessionOpen(rule.sessionId)
      ? tr('会话已连接，桥接数据可送达远端')
      : tr('会话未连接：仅验证上位机侧链路，连接后再用真实报文验证完整通路'));
    const outcome = rule.backend === 'tcp'
      ? await this.selfTestTcp(rule, checks)
      : await this.selfTestCom(rule, inst, checks);
    return {
      ok: outcome.ok, ruleId, backend: rule.backend,
      endpoint: vspEndpoint(rule), message: outcome.message, checks,
    };
  }

  // ── 内部 ───────────────────────────────────────────────────────────
  private status(ruleId: string, inst: Instance, message?: string): VspStatus {
    return {
      ruleId,
      sessionId: inst.rule.sessionId,
      backend: inst.rule.backend,
      running: true,
      endpoint: vspEndpoint(inst.rule),
      message: message ?? inst.message,
      signals: cloneSignals(inst.signals),
      clients: inst.clients,
      baudRate: inst.baudRate,
      limits: inst.limits,
    };
  }

  private emit(ruleId: string, inst: Instance, message?: string): void {
    this.deps.emitStatus(this.status(ruleId, inst, message));
  }

  private fail(ruleId: string, inst: Instance, message: string): void {
    inst.message = message;
    this.emit(ruleId, inst);
    this.deps.logError(tr('虚拟串口桥写入失败：{msg}', { msg: message }));
  }

  /** TCP 后端自检：能连上 + 服务端声明 COM-PORT-OPTION，即视为上位机侧链路可用。 */
  private selfTestTcp(rule: VirtualPortRule, checks: string[]): Promise<{ ok: boolean; message: string }> {
    return new Promise((resolve) => {
      const sock = net.createConnection({ host: '127.0.0.1', port: rule.tcpPort });
      let buf = Buffer.alloc(0);
      let done = false;
      const finish = (ok: boolean, message: string) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        sock.removeAllListeners();
        sock.destroy();
        resolve({ ok, message });
      };
      const timer = setTimeout(
        () => finish(false, tr('自检超时：{ms} ms 内未完成 RFC2217 协商', { ms: VSP_SELFTEST_TIMEOUT_MS })),
        VSP_SELFTEST_TIMEOUT_MS,
      );
      sock.on('connect', () => {
        checks.push(tr('本地监听端口 {port} 可连接', { port: rule.tcpPort }));
      });
      sock.on('data', (chunk: Buffer) => {
        buf = Buffer.concat([buf, chunk]);
        if (!buf.includes(Buffer.from([0xff, 0xfb, COM_PORT_OPTION]))) return;
        checks.push(tr('RFC2217 协商正常：服务端已声明 COM-PORT-OPTION'));
        checks.push(tr('TCP 后端没有端口对方向概念；自检不向会话注入探针字节'));
        finish(true, tr('TCP 链路正常：可连接且 RFC2217 协商通过'));
      });
      sock.on('error', (e) => {
        checks.push(tr('连接失败：{msg}', { msg: e.message }));
        finish(false, tr('TCP 自检失败：无法连接本地监听端口'));
      });
    });
  }

  /** 真 COM 后端自检：临时占用对端端口读回探针，验证端口对方向与透传。 */
  private selfTestCom(
    rule: VirtualPortRule,
    inst: Instance,
    checks: string[],
  ): Promise<{ ok: boolean; message: string }> {
    if (!rule.comPeerPort.trim()) {
      return Promise.resolve({
        ok: false,
        message: tr('请先填写「留给上位机的另一端」，才能验证端口对方向'),
      });
    }
    const probe = Buffer.from(VSP_PROBE_MAGIC, 'ascii');
    let peer: SerialPort;
    try {
      peer = new SerialPort({ path: rule.comPeerPort, baudRate: rule.baudRate, autoOpen: false });
    } catch (e: any) {
      return Promise.resolve({
        ok: false,
        message: tr('对端端口打开失败：{msg}', { msg: String(e?.message || e) }),
      });
    }
    return new Promise((resolve) => {
      let received = Buffer.alloc(0);
      let done = false;
      const finish = (ok: boolean, message: string) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try {
          peer.removeAllListeners('data');
          if (peer.isOpen) peer.close();
        } catch { /* 关闭失败不影响自检结论 */ }
        resolve({ ok, message });
      };
      const timer = setTimeout(
        () => finish(false, tr('自检超时：未在 {ms} ms 内从对端读回探针', { ms: VSP_SELFTEST_TIMEOUT_MS })),
        VSP_SELFTEST_TIMEOUT_MS,
      );
      peer.on('data', (d: Buffer) => {
        received = Buffer.concat([received, d]);
        if (!received.includes(probe)) return;
        checks.push(tr('方向正确：CommBridge 端写入的探针已从「{port}」读回', { port: rule.comPeerPort }));
        checks.push(tr('反向（上位机→远端）请用真实报文确认：自检不向会话注入字节'));
        finish(true, tr('端口对自检通过：{a} → {b} 可透传', { a: rule.comPort, b: rule.comPeerPort }));
      });
      peer.on('error', (e) => {
        checks.push(tr('对端端口读取失败：{msg}', { msg: e.message }));
        finish(false, tr('端口对自检失败：对端端口读取异常'));
      });
      peer.open((err) => {
        if (err) {
          checks.push(tr('对端端口打开失败：{msg}', { msg: err.message }));
          finish(false, tr('无法打开对端端口，可能已被上位机占用；关闭上位机后重试'));
          return;
        }
        checks.push(tr('已临时打开对端端口 {port}', { port: rule.comPeerPort }));
        try {
          inst.write(probe);
        } catch (e: any) {
          finish(false, tr('探针写入失败：{msg}', { msg: String(e?.message || e) }));
        }
      });
    });
  }

  /** 上位机 → 远端：原样送会话底层连接，不套帧封装 / 动态校验 / 变量替换 */
  private inbound(inst: Instance, bytes: Buffer): void {
    if (!bytes.length) return;
    const b64 = bytes.toString('base64');
    const peer = inst.rule.targetPeer.trim() || undefined;
    void this.deps.sendToSession(inst.rule.sessionId, b64, peer).then((res) => {
      if (!res.ok) inst.message = res.message || tr('会话发送失败');
    }).catch((e) => {
      inst.message = String(e?.message || e);
    });
    this.deps.emitData({
      ruleId: inst.rule.id, sessionId: inst.rule.sessionId,
      dir: 'in', ts: Date.now(), b64,
    });
  }

  private async createTcp(rule: VirtualPortRule): Promise<Instance> {
    const sockets = new Map<net.Socket, { parser: TelnetParser; negotiated: boolean }>();
    const inst: Instance = {
      rule,
      signals: { ...EMPTY_VSP_SIGNALS },
      clients: 0,
      message: tr('监听中'),
      baudRate: rule.baudRate,
      limits: [
        tr('BREAK 仅上报状态，不产生真实电平时序'),
        tr('波特率 pacing 不仿真，字节原样透传'),
      ],
      write: (bytes) => {
        const wire = Buffer.from(escapeData(new Uint8Array(bytes)));
        for (const s of sockets.keys()) if (!s.destroyed) s.write(wire);
      },
      applySignals: (patch) => {
        if (patch.rts !== undefined) inst.signals.rts = patch.rts;
        if (patch.dtr !== undefined) inst.signals.dtr = patch.dtr;
        if (patch.brk !== undefined) inst.signals.brk = patch.brk;
        const modem = Buffer.from(buildServerNotifyModemState({
          dcd: inst.signals.dcd, ri: inst.signals.ri,
          dsr: inst.signals.dsr, cts: inst.signals.cts,
        }));
        for (const [s, st] of sockets) {
          if (!st.negotiated || s.destroyed) continue;
          s.write(modem);
          if (patch.brk !== undefined) {
            s.write(Buffer.from(buildServerNotifyLineState(patch.brk ? LINESTATE_BREAK : 0)));
          }
        }
      },
      stop: () => {},
    };

    const server = net.createServer((sock) => {
      const st = { parser: new TelnetParser(), negotiated: false };
      sockets.set(sock, st);
      inst.clients = sockets.size;
      sock.write(Buffer.from(buildServerWill()));
      this.emit(rule.id, inst);

      sock.on('data', (chunk) => {
        const parsed = st.parser.push(new Uint8Array(chunk));
        for (const n of parsed.negotiations) {
          if (n.option === COM_PORT_OPTION && n.verb === DO) {
            st.negotiated = true;
            sock.write(Buffer.from(buildServerNotifyModemState({
              dcd: inst.signals.dcd, ri: inst.signals.ri,
              dsr: inst.signals.dsr, cts: inst.signals.cts,
            })));
          }
        }
        for (const cmd of parsed.commands) {
          // RFC 2217：每条客户端命令都要用 code+100 确认
          if (cmd.code === CP.SET_BAUDRATE && cmd.args.length >= 4) {
            const b = (cmd.args[0] << 24) | (cmd.args[1] << 16) | (cmd.args[2] << 8) | cmd.args[3];
            if (b > 0) inst.baudRate = b >>> 0;
            this.emit(rule.id, inst);
          }
          if (cmd.code === CP.SET_CONTROL || cmd.code === CP.SET_MODEMSTATE_MASK) {
            // 控制值按字节回显；不臆测各客户端私有编码，也不产生真实电平时序
            if (cmd.code === CP.SET_CONTROL && cmd.args.length) {
              inst.signals.rts = !!(cmd.args[0] & 0x02);
              inst.signals.dtr = !!(cmd.args[0] & 0x01);
              this.emit(rule.id, inst);
            }
          }
          sock.write(Buffer.from(buildServerResponse(cmd.code, cmd.args)));
        }
        if (parsed.data.length) this.inbound(inst, Buffer.from(parsed.data));
      });
      sock.on('close', () => {
        sockets.delete(sock);
        inst.clients = sockets.size;
        this.emit(rule.id, inst);
      });
      sock.on('error', (e) => this.fail(rule.id, inst, e.message));
    });

    const host = rule.localOnly === false ? '0.0.0.0' : '127.0.0.1';
    await new Promise<void>((resolve, reject) => {
      const onError = (e: Error) => reject(e);
      server.once('error', onError);
      server.listen(rule.tcpPort, host, () => {
        server.removeListener('error', onError);
        server.on('error', (e) => this.fail(rule.id, inst, e.message));
        resolve();
      });
    });

    inst.message = tr('监听 {host}:{port}', { host, port: rule.tcpPort });
    inst.stop = () => {
      for (const s of sockets.keys()) s.destroy();
      sockets.clear();
      inst.clients = 0;
      server.close();
    };
    return inst;
  }

  private async createCom(rule: VirtualPortRule): Promise<Instance> {
    const port = new SerialPort({
      path: rule.comPort,
      baudRate: rule.baudRate,
      autoOpen: false,
    });
    const inst: Instance = {
      rule,
      signals: { ...EMPTY_VSP_SIGNALS },
      clients: 0,
      message: tr('已打开 {port}', { port: rule.comPort }),
      baudRate: rule.baudRate,
      limits: [tr('端口对需由 com0com / VSPD 等驱动预先创建')],
      write: (bytes) => {
        // 复制为独立 Buffer：Windows 原生绑定对 byteOffset≠0 的共享内存写入会报错
        const safe = Buffer.alloc(bytes.length);
        bytes.copy(safe);
        port.write(safe);
      },
      applySignals: (patch) => {
        const next: Record<string, boolean> = {};
        if (patch.rts !== undefined) { const v = !!patch.rts; inst.signals.rts = v; next.rts = v; }
        if (patch.dtr !== undefined) { const v = !!patch.dtr; inst.signals.dtr = v; next.dtr = v; }
        if (patch.brk !== undefined) { const v = !!patch.brk; inst.signals.brk = v; next.brk = v; }
        if (Object.keys(next).length) {
          // set() 在部分绑定上不返回 Promise；异步错误统一由 port.on('error') 兜住
          try { port.set(next); } catch { /* 驱动不支持时忽略 */ }
        }
      },
      stop: () => {},
    };

    port.on('data', (d: Buffer) => this.inbound(inst, d));
    port.on('error', (e) => this.fail(rule.id, inst, e.message));

    await new Promise<void>((resolve, reject) => {
      port.open((err) => (err ? reject(err) : resolve()));
    });

    // 输入线轮询：驱动未上报的线保持 null（三态），不伪装成低电平
    const timer = setInterval(() => {
      if (!port.isOpen) return;
      port.get((err, bits) => {
        if (err) return;
        const n = normalizeModemBits(bits || {});
        const changed = n.cts !== inst.signals.cts || n.dsr !== inst.signals.dsr
          || n.dcd !== inst.signals.dcd || n.ri !== inst.signals.ri;
        inst.signals.cts = n.supported.cts ? n.cts : null;
        inst.signals.dsr = n.supported.dsr ? n.dsr : null;
        inst.signals.dcd = n.supported.dcd ? n.dcd : null;
        inst.signals.ri = n.supported.ri ? n.ri : null;
        if (changed) this.emit(rule.id, inst);
      });
    }, 250);

    inst.stop = () => {
      clearInterval(timer);
      port.removeAllListeners('data');
      if (port.isOpen) port.close();
    };
    return inst;
  }
}
