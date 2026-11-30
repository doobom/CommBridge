import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CommController } from '../hooks/useComm';
import type { NetConfig, SerialSignals, MqttConfig, SerialConfig, Session } from '../types';
import { useI18n } from '../i18n';
import { MODEM_LINES } from '../utils/serialSignals';
import HintTip from './HintTip';

const BAUDS = [300, 600, 1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600];

/** 把浮层定位到触发按钮附近并夹在视口内（与 SendPanel 的 placePopover 同源）。 */
function placePopover(btn: HTMLElement, pop: HTMLElement) {
  const r = btn.getBoundingClientRect();
  const m = 8;
  const ph = pop.offsetHeight;
  const pw = pop.offsetWidth;
  let top: number;
  if (r.top >= ph + m) top = r.top - ph - m;
  else if (window.innerHeight - r.bottom >= ph + m) top = r.bottom + m;
  else top = Math.max(m, window.innerHeight - ph - m);
  let left = r.left;
  if (left + pw > window.innerWidth - m) left = window.innerWidth - pw - m;
  if (left < m) left = m;
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
}

export default function ConfigBar({ session, comm }: { session: Session; comm: CommController }) {
  const { t } = useI18n();
  const isOpen = session.status === 'open' || session.status === 'connecting';
  const isSerial = session.kind === 'serial';

  useEffect(() => {
    if (isSerial && comm.ports.length === 0) comm.refreshPorts();
  }, [isSerial, comm]);

  const toggleOpen = () => {
    if (isOpen) comm.closeSession(session.id);
    else comm.openSession(session.id);
  };

  return (
    <div className="config-bar">
      {session.kind === 'serial' ? (
        <SerialCfg session={session} comm={comm} />
      ) : session.kind === 'mqtt-client' ? (
        <MqttCfg session={session} comm={comm} />
      ) : (
        <NetCfg session={session} comm={comm} />
      )}

      {session.kind === 'tcp-server' && <TcpTarget session={session} comm={comm} />}
      <div className="grp" style={{ marginLeft: 'auto' }}>
        <label className="cfg-inline" title={t('掉线或设备重新插入后按间隔自动重新打开连接')}>
          <input
            type="checkbox"
            checked={!!session.autoReconnect}
            onChange={(e) => comm.setAutoReconnect(session.id, e.target.checked)}
          />
          {t('自动重连')}
        </label>
        <input
          className="field tiny"
          type="number"
          min={200}
          max={600000}
          value={session.reconnectDelayMs || 2000}
          disabled={!session.autoReconnect}
          onChange={(e) =>
            comm.setAutoReconnect(session.id, true, Math.max(200, Number(e.target.value) || 2000))
          }
        />
        <span style={{ color: 'var(--text-faint)', fontSize: 11 }}>ms</span>
      </div>
      <div className="grp">
        <button className={`btn ${isOpen ? 'danger' : 'primary'}`} onClick={toggleOpen} disabled={session.status === 'connecting'}>
          {session.status === 'connecting' ? t('连接中…') : isOpen ? t('断开') : session.kind === 'serial' ? t('打开') : t('连接 / 监听')}
        </button>
      </div>
    </div>
  );
}

/**
 * TCP 服务端：选择下发目标，默认广播给全部客户端。
 * 客户端地址长度不可控（IPv4 / IPv6 / 主机名 + 端口），任何固定宽度都会再次截断，
 * 因此 select 只做弹性宽度 + 完整地址 tooltip，全量清单交给浮层浏览 / 搜索 / 复制。
 */
function TcpTarget({ session, comm }: { session: Session; comm: CommController }) {
  const { t } = useI18n();
  const list = comm.peers[session.id] || [];
  const target = comm.targets[session.id] || '';
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const broadcast = t('广播（全部 {n} 个客户端）', { n: list.length });
  const currentLabel = target || broadcast;
  const filtered = list.filter((p) => p.toLowerCase().includes(query.trim().toLowerCase()));

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (popRef.current?.contains(e.target as Node) || btnRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  useLayoutEffect(() => {
    if (open && btnRef.current && popRef.current) placePopover(btnRef.current, popRef.current);
  }, [open, list.length, query]);

  const pick = (peer: string) => {
    comm.setTarget(session.id, peer);
    setOpen(false);
  };

  return (
    <div className="grp">
      <label>{t('下发目标')}</label>
      <select
        className="field tcp-target-select"
        value={target}
        title={currentLabel}
        onChange={(e) => comm.setTarget(session.id, e.target.value)}
      >
        <option value="">{broadcast}</option>
        {list.map((p) => <option key={p} value={p}>{p}</option>)}
      </select>
      <button ref={btnRef} className="btn sm" onClick={() => setOpen((v) => !v)} title={t('查看全部客户端')}>
        {t('客户端 ({n})', { n: list.length })}
      </button>
      {open && (
        <div ref={popRef} className="qc-pop peer-pop">
          <div className="qc-add">
            <input
              className="qc-name"
              value={query}
              placeholder={t('搜索地址')}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className={`pop-item peer-item ${!target ? 'active' : ''}`} onClick={() => pick('')}>
            <span className="peer-addr">{broadcast}</span>
            {!target && <span className="peer-cur">{t('当前')}</span>}
          </div>
          {filtered.length === 0 && (
            <div className="pop-item peer-empty">{list.length ? t('无匹配客户端') : t('暂无客户端连接')}</div>
          )}
          {filtered.map((p) => (
            <div key={p} className={`pop-item peer-item ${target === p ? 'active' : ''}`} onClick={() => pick(p)}>
              <span className="peer-addr">{p}</span>
              {target === p && <span className="peer-cur">{t('当前')}</span>}
              <button
                className="peer-copy"
                title={t('复制地址')}
                onClick={(e) => {
                  e.stopPropagation();
                  void navigator.clipboard?.writeText(p).catch(() => {});
                }}
              >
                ⧉
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * 完整串口控制信号栈：输入 CTS / DSR / DCD / RI（原生 get() 读取）、
 * 输出 RTS / DTR（由串口参数下发并回显）、以及 BREAK 线路中断。
 * 某条线驱动不上报时显示「?」而不是熄灭的绿灯，避免把「不支持」误读为「低电平」。
 */
function SerialSignalBox({
  session, cfg,
}: {
  session: Session;
  cfg: SerialConfig;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [bits, setBits] = useState<SerialSignals | null>(null);
  const [brk, setBrk] = useState(false);

  useEffect(() => {
    if (!open || session.status !== 'open') {
      setBits(null);
      return;
    }
    let alive = true;
    const tick = () => {
      void window.api.getSignals(session.id)
        .then((v) => { if (alive) setBits(v); })
        .catch(() => { if (alive) setBits(null); });
    };
    tick();
    const id = setInterval(tick, 500);
    return () => { alive = false; clearInterval(id); };
  }, [open, session.id, session.status]);

  const breakOn = bits?.brk ?? brk;
  const toggleBreak = async () => {
    const next = !breakOn;
    setBrk(next);
    await window.api.setBreak(session.id, next);
  };

  return (
    <div className="grp serial-signals">
      <button
        className={`btn sm ${open ? 'primary' : ''}`}
        onClick={() => setOpen((v) => !v)}
        title={t('输入 CTS / DSR / DCD / RI，输出 RTS / DTR，以及 BREAK 线路中断')}
      >
        {t('信号线')}
      </button>
      {open && (
        <span className="signal-box">
          <span className="signal-group">{t('输入')}</span>
          {MODEM_LINES.map((k) => {
            const v = bits ? bits[k] : null;
            const supported = bits?.supported[k] ?? false;
            const cls = v === true ? 'on' : v === null ? 'unknown' : '';
            return (
              <span
                key={k}
                className={`signal-led ${cls}`}
                title={supported ? `${k.toUpperCase()}: ${v ? t('高电平') : t('低电平')}` : t('驱动不支持 {line}', { line: k.toUpperCase() })}
              >
                {k.toUpperCase()}{v === null ? '?' : ''}
              </span>
            );
          })}
          <span className="signal-sep" />
          <span className="signal-group">{t('输出')}</span>
          <span className={`signal-led out ${(bits?.rts ?? cfg.rts) ? 'on' : ''}`} title="RTS">RTS</span>
          <span className={`signal-led out ${(bits?.dtr ?? cfg.dtr) ? 'on' : ''}`} title="DTR">DTR</span>
          <button className={`btn sm ${breakOn ? 'danger' : ''}`} onClick={toggleBreak}>BREAK</button>
          {!bits && <span className="dv-hint">{t('串口未打开或读取失败')}</span>}
          {bits?.source === 'fallback' && <span className="dv-hint">{t('驱动未返回信号线状态')}</span>}
        </span>
      )}
    </div>
  );
}

function SerialCfg({ session, comm }: { session: Session; comm: CommController }) {
  const { t } = useI18n();
  const cfg = session.config as SerialConfig;
  const up = (patch: Partial<SerialConfig>) => comm.updateConfig(session.id, patch);

  const onSignal = (patch: Partial<SerialConfig>) => {
    up(patch);
    if (session.status === 'open') {
      const c = { ...cfg, ...patch };
      comm.setSignals(session.id, c.rts, c.dtr);
    }
  };

  return (
    <>
      <div className="grp">
        <label>{t('端口')}</label>
        <select className="field mid" value={cfg.path} onChange={(e) => up({ path: e.target.value })}>
          <option value="">{t('选择端口')}</option>
          {comm.ports.map((p) => (
            <option key={p.path} value={p.path}>
              {p.path}
              {p.manufacturer ? ` (${p.manufacturer})` : ''}
            </option>
          ))}
        </select>
        <button className="btn sm" onClick={() => comm.refreshPorts()} title={t('刷新端口')}>
          ↻
        </button>
      </div>
      <div className="grp">
        <label>{t('波特率')}</label>
        <select className="field short" value={cfg.baudRate} onChange={(e) => up({ baudRate: Number(e.target.value) })}>
          {BAUDS.map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </select>
      </div>
      <div className="grp">
        <label>{t('数据位')}</label>
        <select className="field short" value={cfg.dataBits} onChange={(e) => up({ dataBits: Number(e.target.value) as any })}>
          {[5, 6, 7, 8].map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      </div>
      <div className="grp">
        <label>{t('停止位')}</label>
        <select className="field short" value={cfg.stopBits} onChange={(e) => up({ stopBits: Number(e.target.value) as any })}>
          {[1, 1.5, 2].map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      </div>
      <div className="grp">
        <label>{t('校验')}</label>
        <select className="field short" value={cfg.parity} onChange={(e) => up({ parity: e.target.value as any })}>
          {['none', 'even', 'odd', 'mark', 'space'].map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </div>
      <div className="grp">
        <label>{t('流控')}</label>
        <select className="field short" value={cfg.flowControl} onChange={(e) => up({ flowControl: e.target.value as any })}>
          <option value="none">{t('无')}</option>
          <option value="hardware">RTS/CTS</option>
          <option value="software">XON/XOFF</option>
        </select>
      </div>
      <div className="grp">
        <label>RTS</label>
        <input type="checkbox" checked={cfg.rts} onChange={(e) => onSignal({ rts: e.target.checked })} />
        <label>DTR</label>
        <input type="checkbox" checked={cfg.dtr} onChange={(e) => onSignal({ dtr: e.target.checked })} />
      </div>
      <SerialSignalBox session={session} cfg={cfg} />
    </>
  );
}

function MqttCfg({ session, comm }: { session: Session; comm: CommController }) {
  const { t } = useI18n();
  const cfg = session.config as MqttConfig;
  const up = (patch: Partial<MqttConfig>) => comm.updateConfig(session.id, patch);

  const browse = (field: 'caCertPath' | 'clientCertPath' | 'clientKeyPath') => {
    void window.api.selectCertFile().then((p) => {
      if (p) up({ [field]: p } as Partial<MqttConfig>);
    });
  };

  return (
    <>
      <div className="grp">
        <label>Broker</label>
        <input className="field mid" value={cfg.url} placeholder="mqtt://host:1883" onChange={(e) => up({ url: e.target.value })} />
      </div>
      <div className="grp">
        <label>ClientID</label>
        <input className="field short" value={cfg.clientId} placeholder={t('留空自动生成')} onChange={(e) => up({ clientId: e.target.value })} />
      </div>
      <div className="grp">
        <label>{t('用户')}</label>
        <input className="field short" value={cfg.username} onChange={(e) => up({ username: e.target.value })} />
        <label>{t('密码')}</label>
        <input className="field short" type="password" value={cfg.password} onChange={(e) => up({ password: e.target.value })} />
      </div>
      <div className="grp">
        <label>{t('订阅主题')}</label>
        <HintTip tip={t('订阅主题提示：多个主题用逗号分隔；单层通配 + 匹配一级，多层通配 # 只能出现在末尾，例如 sensor/+/temp 与 data/#。')} />
        <input
          className="field mid"
          value={cfg.subscribeTopic}
          placeholder={t('逗号分隔多个主题')}
          title={t('多个用逗号分隔，支持 + / #')}
          onChange={(e) => up({ subscribeTopic: e.target.value })}
        />
      </div>
      <div className="grp">
        <label>{t('发布主题')}</label>
        <input className="field mid" value={cfg.publishTopic} onChange={(e) => up({ publishTopic: e.target.value })} />
      </div>
      <div className="grp">
        <label>QoS</label>
        <select className="field short" value={cfg.qos} onChange={(e) => up({ qos: Number(e.target.value) as 0 | 1 | 2 })}>
          <option value={0}>0</option>
          <option value={1}>1</option>
          <option value={2}>2</option>
        </select>
        <label className="cfg-inline">
          <input type="checkbox" checked={cfg.retain} onChange={(e) => up({ retain: e.target.checked })} /> Retain
        </label>
      </div>
      <div className="grp">
        <label className="cfg-inline">
          <input
            type="checkbox"
            checked={cfg.tlsEnabled}
            onChange={(e) => up({ tlsEnabled: e.target.checked })}
          />
          TLS / mTLS
        </label>
        {cfg.tlsEnabled && (
          <label className="cfg-inline">
            <input
              type="checkbox"
              checked={cfg.rejectUnauthorized}
              onChange={(e) => up({ rejectUnauthorized: e.target.checked })}
            />
            {t('校验证书链')}
          </label>
        )}
      </div>
      {cfg.tlsEnabled && (
        <>
          <div className="grp" style={{ flexBasis: '100%' }}>
            <label style={{ width: 72 }}>{t('CA 证书')}</label>
            <input className="field" style={{ width: 280 }} value={cfg.caCertPath} placeholder={t('可选，服务端证书链校验')} onChange={(e) => up({ caCertPath: e.target.value })} />
            <button className="btn sm" onClick={() => browse('caCertPath')}>{t('浏览…')}</button>
          </div>
          <div className="grp" style={{ flexBasis: '100%' }}>
            <label style={{ width: 72 }}>{t('客户端证书')}</label>
            <input className="field" style={{ width: 280 }} value={cfg.clientCertPath} placeholder={t('双向认证时必填')} onChange={(e) => up({ clientCertPath: e.target.value })} />
            <button className="btn sm" onClick={() => browse('clientCertPath')}>{t('浏览…')}</button>
          </div>
          <div className="grp" style={{ flexBasis: '100%' }}>
            <label style={{ width: 72 }}>{t('客户端私钥')}</label>
            <input className="field" style={{ width: 280 }} value={cfg.clientKeyPath} placeholder={t('双向认证时必填')} onChange={(e) => up({ clientKeyPath: e.target.value })} />
            <button className="btn sm" onClick={() => browse('clientKeyPath')}>{t('浏览…')}</button>
          </div>
        </>
      )}
    </>
  );
}

function NetCfg({ session, comm }: { session: Session; comm: CommController }) {
  const { t } = useI18n();
  const cfg = session.config as NetConfig;
  const up = (patch: Partial<NetConfig>) => comm.updateConfig(session.id, patch);
  if (cfg.type === 'tcp-client') {
    return (
      <>
        <div className="grp">
          <label>{t('主机')}</label>
          <input className="field mid" value={cfg.host} onChange={(e) => up({ host: e.target.value })} />
        </div>
        <div className="grp">
          <label>{t('端口')}</label>
          <input
            className="field short"
            type="number"
            value={cfg.port}
            onChange={(e) => up({ port: Number(e.target.value) })}
          />
        </div>
      </>
    );
  }
  if (cfg.type === 'tcp-server') {
    return (
      <div className="grp">
        <label>{t('监听端口')}</label>
        <input
          className="field short"
          type="number"
          value={cfg.port}
          onChange={(e) => up({ port: Number(e.target.value) })}
        />
        <span style={{ color: 'var(--text-faint)', fontSize: 11 }}>{t('绑定 0.0.0.0')}</span>
      </div>
    );
  }
  // udp
  return (
    <>
      <div className="grp">
        <label>{t('目标主机')}</label>
        <input className="field mid" value={cfg.host} onChange={(e) => up({ host: e.target.value })} />
      </div>
      <div className="grp">
        <label>{t('目标端口')}</label>
        <input
          className="field short"
          type="number"
          value={cfg.port}
          onChange={(e) => up({ port: Number(e.target.value) })}
        />
      </div>
      <div className="grp">
        <label>{t('本地端口')}</label>
        <input
          className="field short"
          type="number"
          value={cfg.localPort || 0}
          onChange={(e) => up({ localPort: Number(e.target.value) })}
        />
        <span style={{ color: 'var(--text-faint)', fontSize: 11 }}>{t('0=自动')}</span>
      </div>
      <div className="grp">
        <label className="cfg-inline">
          <input type="checkbox" checked={!!cfg.broadcast} onChange={(e) => up({ broadcast: e.target.checked })} />
          {t('允许广播')}
        </label>
      </div>
      <div className="grp">
        <label>{t('组播组')}</label>
        <HintTip tip={t('组播组提示：留空不使用组播；填入 D 类地址（224.0.0.0 ~ 239.255.255.255）后加入该组播组，例如 239.1.2.3；多网卡机器可再指定「组播网卡」，留空由系统自动选择。')} />
        <input
          className="field mid"
          value={cfg.multicastGroup || ''}
          placeholder={t('例如 239.1.2.3')}
          title={t('留空不使用组播，例如 239.1.2.3')}
          onChange={(e) => up({ multicastGroup: e.target.value })}
        />
      </div>
      {!!cfg.multicastGroup && (
        <div className="grp">
          <label>{t('组播网卡')}</label>
          <input
            className="field mid"
            value={cfg.multicastInterface || ''}
            placeholder={t('留空由系统选择')}
            onChange={(e) => up({ multicastInterface: e.target.value })}
          />
        </div>
      )}
    </>
  );
}
