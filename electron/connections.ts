// 主进程连接管理：串口(serialport) + 网络(net/dgram) + MQTT
import { SerialPort } from 'serialport';
import * as mqtt from 'mqtt';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as dgram from 'node:dgram';
import type {
  DataEvent, ErrorEvent, ForwardRule, MqttConfig, NetConfig, PeerEvent,
  SerialSignals, Session, SerialConfig, StatusEvent,
} from '../src/types';
import { tr } from '../src/i18n/strings';
import { fallbackModem, normalizeModemBits } from '../src/utils/serialSignals';

interface Emitters {
  onData: (e: DataEvent) => void;
  onStatus: (e: StatusEvent) => void;
  onError: (e: ErrorEvent) => void;
  /** TCP 服务端客户端列表变化（接入 / 断开） */
  onPeers: (e: PeerEvent) => void;
}

type Conn =
  | { kind: 'serial'; port: SerialPort }
  | { kind: 'tcp-client'; socket: net.Socket }
  | { kind: 'tcp-server'; server: net.Server; sockets: Map<string, net.Socket> }
  | { kind: 'udp'; socket: dgram.Socket; cfg: NetConfig }
  | { kind: 'mqtt'; client: ReturnType<typeof mqtt.connect>; cfg: MqttConfig };

export class ConnectionManager {
  private conns = new Map<string, Conn>();
  // 转发规则：source sessionId -> 目标 sessionId 列表
  private forwardMap = new Map<string, string[]>();
  // 串口输出线 / BREAK 的下发状态（get() 只能读输入线，输出线由我们自己记账）
  private serialOut = new Map<string, { rts: boolean; dtr: boolean; brk: boolean }>();
  // 虚拟串口桥：会话 RX 需要同时转发给该会话绑定的桥接实例
  private bridgeRx: ((id: string, b64: string, peer?: string) => void) | null = null;

  constructor(private emit: Emitters) {}

  /** 由 main.ts 注入虚拟串口桥的 RX 回调（避免 ConnectionManager 反向依赖桥接实现） */
  setBridgeRxHandler(fn: (id: string, b64: string, peer?: string) => void) {
    this.bridgeRx = fn;
  }

  /** 虚拟串口桥启动 / 自检用：判断会话底层连接当前是否可写。 */
  isSessionOpen(id: string): boolean {
    const conn = this.conns.get(id);
    if (!conn) return false;
    if (conn.kind === 'serial') return !!conn.port.isOpen;
    if (conn.kind === 'tcp-client') return !conn.socket.destroyed && !conn.socket.connecting;
    if (conn.kind === 'tcp-server') return !!conn.server.listening;
    if (conn.kind === 'mqtt') return !!conn.client.connected;
    // udp：closeSession 会删除 conns 条目，存在即视为已绑定
    return true;
  }

  async listPorts() {
    return SerialPort.list();
  }

  /** 设置转发规则（由渲染端下发，持久化在渲染端 localStorage） */
  setForward(rules: ForwardRule[]) {
    this.forwardMap.clear();
    for (const r of rules) {
      if (!r.sourceId || r.targetIds.length === 0) continue;
      this.forwardMap.set(r.sourceId, r.targetIds.filter((t) => t && t !== r.sourceId));
    }
  }

  /** 收到数据：先广播 RX，再按转发规则发往目标会话（仅转发“真正收到”的数据） */
  private handleRx(id: string, b64: string, peer?: string) {
    this.emit.onData({ sessionId: id, dir: 'rx', ts: Date.now(), b64, peer });
    // 虚拟串口桥：把远端数据原样送到上位机侧（不改帧、不走渲染端封装）
    this.bridgeRx?.(id, b64, peer);
    const targets = this.forwardMap.get(id);
    if (targets && targets.length) {
      for (const tid of targets) {
        // 忽略转发结果；目标未打开时 send 会返回错误但不影响主链路
        this.send(tid, b64).catch(() => {});
      }
    }
  }

  private closeExisting(id: string) {
    const c = this.conns.get(id);
    if (!c) return;
    try {
      if (c.kind === 'serial') c.port.destroy();
      else if (c.kind === 'tcp-client') c.socket.destroy();
      else if (c.kind === 'tcp-server') {
        for (const s of c.sockets.values()) s.destroy();
        c.server.close();
      } else if (c.kind === 'udp') c.socket.close();
      else if (c.kind === 'mqtt') c.client.end(true);
    } catch {
      /* ignore */
    }
    this.conns.delete(id);
    this.serialOut.delete(id);
  }

  async open(session: Session): Promise<{ ok: boolean; message?: string }> {
    this.closeExisting(session.id);
    try {
      if (session.kind === 'serial') {
        await this.openSerial(session.id, session.config as SerialConfig);
      } else if (session.kind === 'mqtt-client') {
        await this.openMqtt(session.id, session.config as MqttConfig);
      } else {
        await this.openNet(session.id, session.config as NetConfig);
      }
      return { ok: true };
    } catch (err: any) {
      this.emit.onStatus({ sessionId: session.id, status: 'error', text: String(err?.message || err) });
      return { ok: false, message: String(err?.message || err) };
    }
  }

  private openSerial(id: string, cfg: SerialConfig): Promise<void> {
    return new Promise((resolve, reject) => {
      const port = new SerialPort(
        {
          path: cfg.path,
          baudRate: cfg.baudRate,
          dataBits: cfg.dataBits,
          stopBits: cfg.stopBits,
          parity: cfg.parity,
          rtscts: cfg.flowControl === 'hardware',
          xon: cfg.flowControl === 'software',
          xoff: cfg.flowControl === 'software',
        },
        (err) => {
          if (err) reject(err);
        }
      );

      port.on('open', async () => {
        this.conns.set(id, { kind: 'serial', port });
        this.serialOut.set(id, { rts: !!cfg.rts, dtr: !!cfg.dtr, brk: false });
        try {
          await port.set({ rts: cfg.rts, dtr: cfg.dtr });
        } catch {
          /* some platforms ignore set signals */
        }
        this.emit.onStatus({
          sessionId: id,
          status: 'open',
          text: tr('串口已打开 {path} @ {baud}', { path: cfg.path, baud: cfg.baudRate }),
        });
        resolve();
      });
      port.on('data', (d: Buffer) => this.handleRx(id, d.toString('base64')));
      port.on('close', () => this.emit.onStatus({ sessionId: id, status: 'closed', text: tr('串口已关闭') }));
      port.on('error', (e) => this.emit.onError({ sessionId: id, message: e.message }));
    });
  }

  private openNet(id: string, cfg: NetConfig): Promise<void> {
    if (cfg.type === 'tcp-client') {
      return new Promise((resolve, reject) => {
        const socket = net.connect(cfg.port, cfg.host, () => {
          this.conns.set(id, { kind: 'tcp-client', socket });
          this.emit.onStatus({
            sessionId: id,
            status: 'open',
            text: tr('TCP 已连接 {host}:{port}', { host: cfg.host, port: cfg.port }),
          });
          resolve();
        });
        socket.on('data', (d) => this.handleRx(id, d.toString('base64')));
        socket.on('close', () => this.emit.onStatus({ sessionId: id, status: 'closed', text: tr('TCP 连接已断开') }));
        socket.on('error', (e) => {
          this.emit.onError({ sessionId: id, message: e.message });
          reject(e);
        });
      });
    }

    if (cfg.type === 'tcp-server') {
      return new Promise((resolve, reject) => {
        // Map 以 "ip:port" 为键，既能去重，也让 send(id, b64, peer) 可以精确选路
        const sockets = new Map<string, net.Socket>();
        const publishPeers = () =>
          this.emit.onPeers({ sessionId: id, peers: [...sockets.keys()] });
        const server = net.createServer((sock) => {
          const peer = `${sock.remoteAddress}:${sock.remotePort}`;
          sockets.set(peer, sock);
          publishPeers();
          this.emit.onStatus({
            sessionId: id,
            status: 'open',
            text: tr('客户端接入 {peer}（共 {n}）', { peer, n: sockets.size }),
          });
          sock.on('data', (d) => this.handleRx(id, d.toString('base64'), peer));
          sock.on('close', () => {
            sockets.delete(peer);
            publishPeers();
            this.emit.onStatus({
              sessionId: id,
              status: 'open',
              text: tr('客户端断开 {peer}（共 {n}）', { peer, n: sockets.size }),
            });
          });
          sock.on('error', (e) => this.emit.onError({ sessionId: id, message: e.message }));
        });
        server.on('close', () => {
          sockets.clear();
          publishPeers();
        });
        server.on('error', (e) => {
          this.emit.onError({ sessionId: id, message: e.message });
          reject(e);
        });
        server.listen(cfg.port, () => {
          this.conns.set(id, { kind: 'tcp-server', server, sockets });
          this.emit.onStatus({
            sessionId: id,
            status: 'open',
            text: tr('TCP 服务端监听 :{port}', { port: cfg.port }),
          });
          resolve();
        });
      });
    }

    // udp
    return new Promise((resolve, reject) => {
      const socket = dgram.createSocket('udp4');
      socket.on('message', (msg, rinfo) => {
        this.handleRx(id, msg.toString('base64'), `${rinfo.address}:${rinfo.port}`);
      });
      socket.on('error', (e) => {
        this.emit.onError({ sessionId: id, message: e.message });
        reject(e);
      });
      socket.on('listening', () => {
        const addr = socket.address();
        const failures: string[] = [];
        if (cfg.broadcast) {
          try { socket.setBroadcast(true); } catch (e: any) { failures.push(`SO_BROADCAST: ${e?.message || e}`); }
        }
        const group = (cfg.multicastGroup || '').trim();
        if (group) {
          try {
            socket.addMembership(group, (cfg.multicastInterface || '').trim() || undefined);
            socket.setMulticastTTL(1);
          } catch (e: any) { failures.push(`IP_ADD_MEMBERSHIP: ${e?.message || e}`); }
        }
        if (failures.length) {
          this.emit.onError({ sessionId: id, message: failures.join('; ') });
        }
        this.conns.set(id, { kind: 'udp', socket, cfg });
        this.emit.onStatus({
          sessionId: id,
          status: 'open',
          text: tr('UDP 监听 :{port}', { port: (addr as { port: number }).port }),
        });
        resolve();
      });
      socket.bind(cfg.localPort || 0);
    });
  }

  /** MQTT 客户端：订阅主题的报文作为 RX，publish() 作为 TX。断线后由库自动重连。 */
  private openMqtt(id: string, cfg: MqttConfig): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const opts: mqtt.IClientOptions = {
        clientId: cfg.clientId || undefined,
        username: cfg.username || undefined,
        password: cfg.password || undefined,
        clean: true,
        reconnectPeriod: 2000,
      };

      // mTLS：使能时读取 PEM 文件；任何文件缺失/读取失败都直接失败，避免“以为加密实则明文”的假安全
      if (cfg.tlsEnabled) {
        try {
          const readPem = (p: string, label: string): Buffer => {
            if (!p || !p.trim()) throw new Error(tr('{label}路径为空', { label }));
            return fs.readFileSync(p);
          };
          if (cfg.caCertPath.trim()) opts.ca = readPem(cfg.caCertPath, tr('CA 证书'));
          if (cfg.clientCertPath.trim()) opts.cert = readPem(cfg.clientCertPath, tr('客户端证书'));
          if (cfg.clientKeyPath.trim()) opts.key = readPem(cfg.clientKeyPath, tr('客户端私钥'));
          opts.rejectUnauthorized = cfg.rejectUnauthorized;
        } catch (err: any) {
          reject(new Error(tr('mTLS 证书读取失败：{msg}', { msg: err?.message || err })));
          return;
        }
      }

      const client = mqtt.connect(cfg.url, opts);
      // 先登记，保证错误回调时 closeExisting 能清理客户端
      this.conns.set(id, { kind: 'mqtt', client, cfg });

      client.on('connect', () => {
        settled = true;
        const topics = cfg.subscribeTopic
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean);
        if (topics.length) {
          client.subscribe(topics, { qos: cfg.qos }, (err) => {
            if (err) this.emit.onError({ sessionId: id, message: tr('MQTT 订阅失败：{msg}', { msg: err.message }) });
          });
        }
        this.emit.onStatus({
          sessionId: id,
          status: 'open',
          text: tr('MQTT 已连接 {url} · 订阅 {topic}', {
            url: cfg.url,
            topic: cfg.subscribeTopic || tr('(无)'),
          }),
        });
        resolve();
      });

      client.on('message', (topic, message) => {
        this.handleRx(id, message.toString('base64'), topic);
      });

      client.on('error', (err) => {
        this.emit.onError({ sessionId: id, message: tr('MQTT 错误：{msg}', { msg: err.message }) });
        if (!settled) {
          settled = true;
          reject(err);
        }
      });

      client.on('close', () => {
        this.emit.onStatus({ sessionId: id, status: 'closed', text: tr('MQTT 连接已断开') });
      });
    });
  }

  /**
   * peer 仅用于 TCP 服务端定向下发；txPeer 只影响 TX 数据行的来源标记，
   * 供虚拟串口桥把「上位机→远端」标成 vsp，同时保持原样透传（不套帧封装）。
   */
  async send(id: string, b64: string, peer?: string, txPeer?: string): Promise<{ ok: boolean; message?: string }> {
    const conn = this.conns.get(id);
    if (!conn) return { ok: false, message: tr('连接不存在或未打开') };

    let buf: Buffer;
    try {
      buf = Buffer.from(b64, 'base64');
    } catch (err: any) {
      return { ok: false, message: tr('数据解码失败：') + String(err?.message || err) };
    }
    if (buf.length === 0) return { ok: true };

    try {
      if (conn.kind === 'serial') {
        const port = conn.port;
        if (!port.isOpen) return { ok: false, message: tr('串口未打开，请先打开端口') };
        // 复制为脱离共享内存池的独立 Buffer：避免 Windows 原生绑定因 byteOffset≠0 写入错误字节/报错
        const safe = Buffer.alloc(buf.length);
        buf.copy(safe);
        await new Promise<void>((resolve, reject) => {
          const done = (e: Error | null | undefined) => (e ? reject(e) : resolve());
          try {
            port.write(safe, done);
          } catch (e) {
            reject(e as Error);
          }
        });
        this.emit.onData({ sessionId: id, dir: 'tx', ts: Date.now(), b64, peer: txPeer });
        return { ok: true };
      }

      if (conn.kind === 'tcp-client') {
        const socket = conn.socket;
        socket.write(buf);
        this.emit.onData({ sessionId: id, dir: 'tx', ts: Date.now(), b64, peer: txPeer });
        return { ok: true };
      }

      if (conn.kind === 'tcp-server') {
        if (conn.sockets.size === 0) return { ok: false, message: tr('无客户端连接') };
        if (peer) {
          const target = conn.sockets.get(peer);
          if (!target) return { ok: false, message: tr('指定客户端已断开：{peer}', { peer }) };
          target.write(buf);
          this.emit.onData({ sessionId: id, dir: 'tx', ts: Date.now(), b64, peer: txPeer ?? peer });
        } else {
          for (const s of conn.sockets.values()) s.write(buf);
          this.emit.onData({ sessionId: id, dir: 'tx', ts: Date.now(), b64, peer: txPeer ?? 'broadcast' });
        }
        return { ok: true };
      }

      if (conn.kind === 'udp') {
        const socket = conn.socket;
        // 加入组播组后，目标地址改用组播地址（否则仍按配置里的目标主机发送）
        const targetHost = (conn.cfg.multicastGroup || '').trim() || conn.cfg.host;
        await new Promise<void>((resolve, reject) =>
          socket.send(buf, conn.cfg.port, targetHost, (e) => (e ? reject(e) : resolve()))
        );
        this.emit.onData({ sessionId: id, dir: 'tx', ts: Date.now(), b64, peer: txPeer ?? `${targetHost}:${conn.cfg.port}` });
        return { ok: true };
      }

      if (conn.kind === 'mqtt') {
        const topic = conn.cfg.publishTopic.trim();
        if (!topic) return { ok: false, message: tr('未设置 MQTT 发布主题') };
        if (!conn.client.connected) return { ok: false, message: tr('MQTT 未连接') };
        await new Promise<void>((resolve, reject) => {
          conn.client.publish(topic, buf, { qos: conn.cfg.qos, retain: conn.cfg.retain }, (err) =>
            err ? reject(err) : resolve()
          );
        });
        this.emit.onData({ sessionId: id, dir: 'tx', ts: Date.now(), b64, peer: txPeer ?? topic });
        return { ok: true };
      }

      return { ok: false, message: tr('不支持的连接类型') };
    } catch (err: any) {
      const name = err?.name ? `[${err.name}] ` : '';
      return { ok: false, message: name + String(err?.message || err) };
    }
  }

  /** TCP 服务端当前的客户端地址列表；其它会话类型返回空数组。 */
  listPeers(id: string): string[] {
    const conn = this.conns.get(id);
    return conn && conn.kind === 'tcp-server' ? [...conn.sockets.keys()] : [];
  }

  /**
   * 读取完整串口控制信号栈：CTS / DSR / DCD / RI 输入线 + RTS / DTR / BREAK 输出状态。
   * 打过 RI 补丁的原生 get() 会带上 ri 字段；旧二进制 / 驱动不支持时该线为 null，
   * 界面显示「不支持」而不是伪装成低电平，也不抛异常打断 500ms 轮询。
   */
  async getSignals(id: string): Promise<SerialSignals | null> {
    const conn = this.conns.get(id);
    if (!conn || conn.kind !== 'serial' || !conn.port.isOpen) return null;
    const out = this.serialOut.get(id) || { rts: false, dtr: false, brk: false };
    try {
      // serialport 的 get() 只有回调形式；包一层 Promise 供 UI 轮询 await
      const bits = await new Promise<unknown>((resolve, reject) => {
        conn.port.get((err, status) => {
          if (err) reject(err);
          else resolve(status || {});
        });
      });
      return { ...normalizeModemBits(bits), ...out };
    } catch {
      return { ...fallbackModem(), ...out };
    }
  }

  /** 设置 / 清除 BREAK；多数 USB 转串口芯片支持 set({brk})，不支持时静默忽略。 */
  async setBreak(id: string, on: boolean): Promise<void> {
    const conn = this.conns.get(id);
    if (conn && conn.kind === 'serial' && conn.port.isOpen) {
      try {
        await conn.port.set({ brk: on });
        const cur = this.serialOut.get(id);
        if (cur) this.serialOut.set(id, { ...cur, brk: on });
      } catch {
        /* 驱动不支持时忽略，避免破坏现有连接 */
      }
    }
  }

  async setSignals(id: string, rts: boolean, dtr: boolean): Promise<void> {
    const conn = this.conns.get(id);
    if (conn && conn.kind === 'serial') {
      try {
        await conn.port.set({ rts, dtr });
        const cur = this.serialOut.get(id);
        if (cur) this.serialOut.set(id, { ...cur, rts, dtr });
      } catch {
        /* ignore */
      }
    }
  }

  async close(id: string): Promise<void> {
    this.closeExisting(id);
    this.emit.onStatus({ sessionId: id, status: 'closed', text: tr('已断开') });
  }
}
