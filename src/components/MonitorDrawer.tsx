import { useState } from 'react';
import type { CommController } from '../hooks/useComm';
import type { SerialConfig, Session } from '../types';
import { formatTime } from '../utils/timestamp';
import { base64ToBytes } from '../utils/base64';
import { bufferToAscii, bufferToHex } from '../utils/conversions';
import { useI18n, tr } from '../i18n';

const KIND_COLOR: Record<string, string> = {
  open: 'var(--ok)',
  close: 'var(--text-dim)',
  error: 'var(--err)',
  'device-add': 'var(--rx)',
  'device-remove': 'var(--sys)',
};
const KIND_LABEL: Record<string, string> = {
  open: '打开',
  close: '关闭',
  error: '异常',
  'device-add': '插入',
  'device-remove': '拔出',
};

const KIND_TAG: Record<string, string> = {
  serial: '串口',
  'tcp-client': 'TCP 客户端',
  'tcp-server': 'TCP 服务端',
  udp: 'UDP',
  'mqtt-client': 'MQTT',
};

function fmtDuration(ms: number): string {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return tr('{h}时{m}分', { h, m });
  if (m > 0) return tr('{m}分{sec}秒', { m, sec });
  return tr('{sec}秒', { sec });
}

// 串口会话打开时的“波特率详情”
function serialDetail(cfg: SerialConfig): [string, string][] {
  return [
    ['波特率', `${cfg.baudRate}`],
    ['数据位', `${cfg.dataBits}`],
    ['停止位', `${cfg.stopBits}`],
    ['校验', cfg.parity],
    ['流控', cfg.flowControl === 'none' ? '无' : cfg.flowControl === 'hardware' ? 'RTS/CTS' : 'XON/XOFF'],
    ['RTS', cfg.rts ? '开' : '关'],
    ['DTR', cfg.dtr ? '开' : '关'],
  ];
}

const DIR_LABEL: Record<string, string> = { rx: 'RX', tx: 'TX' };

export default function MonitorDrawer({ comm, onClose }: { comm: CommController; onClose: () => void }) {
  const { t } = useI18n();
  const now = Date.now();
  const log = [...comm.monitorLog].reverse(); // 最新在上
  // 监控范围：hidden 记录“被取消勾选”的会话；默认全部监控
  const [hidden, setHidden] = useState<Set<string>>(new Set());

  const toggleDevice = (id: string) => {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const visibleSessions = comm.sessions.filter((s) => !hidden.has(s.id));

  return (
    <div className="drawer-mask" onClick={onClose}>
      <div className="drawer" onClick={(e) => e.stopPropagation()}>
        <button className="icon-btn close" onClick={onClose}>
          ×
        </button>
        <h3>{t('活动监控')}</h3>
        <div className="hint" style={{ marginTop: 0 }}>
          {t('选择要监控的设备，按时间戳查看其打开详情（波特率等）、接收到的内容与发送的内容。实时刷新。')}
        </div>

        {/* ---------- 监控范围（设备多选） ---------- */}
        <div className="row">
          <label>{t('监控设备 / 会话（点击勾选）')}</label>
          {comm.sessions.length === 0 && <div className="hint">{t('暂无会话，请先在左侧新建')}</div>}
          <div className="mon-devices">
            {comm.sessions.map((s) => {
              const checked = !hidden.has(s.id);
              return (
                <button
                  key={s.id}
                  className={`mon-dev ${checked ? 'on' : ''}`}
                  onClick={() => toggleDevice(s.id)}
                >
                  <span className={`status-dot ${s.status}`} />
                  <span className="mon-dev-name">{s.name}</span>
                  <span className="mon-dev-tag">{t(KIND_TAG[s.kind] || s.kind)}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* ---------- 各设备详情 + 收发内容 ---------- */}
        <div className="row" style={{ display: 'flex', flexDirection: 'column', gap: 10, minHeight: 0 }}>
          <label>{t('设备详情 / 收发内容')}</label>
          {visibleSessions.length === 0 && <div className="hint">{t('未选择任何设备')}</div>}
          {visibleSessions.map((s) => (
            <SessionMonitor key={s.id} session={s} comm={comm} now={now} />
          ))}
        </div>

        {/* ---------- 事件日志 ---------- */}
        <div className="row" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}>
          <label>{t('事件日志（打开 / 关闭 / 设备插拔）')}</label>
          <div className="mon-log">
            {log.length === 0 && <div className="hint">{t('暂无事件')}</div>}
            {log.map((e, i) => (
              <div key={i} className="mon-log-item">
                <span className="mon-dot" style={{ background: KIND_COLOR[e.kind] || 'var(--text-faint)' }} />
                <span className="mon-ts">{formatTime(e.ts)}</span>
                <span className="mon-kind" style={{ color: KIND_COLOR[e.kind] || 'var(--text)' }}>
                  {t(KIND_LABEL[e.kind] || e.kind)}
                </span>
                <span className="mon-text">{e.text}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function SessionMonitor({
  session,
  comm,
  now,
}: {
  session: Session;
  comm: CommController;
  now: number;
}) {
  const { t } = useI18n();
  const openedAt = comm.getOpenedAt(session.id);
  const b = comm.getBytes(session.id);
  const cfg = session.config as SerialConfig;
  const detail: [string, string][] =
    session.kind === 'serial'
      ? serialDetail(cfg)
      : session.kind === 'tcp-client'
      ? [['类型', 'TCP 客户端'], ['主机', (session.config as any).host], ['端口', `${(session.config as any).port}`]]
      : session.kind === 'tcp-server'
      ? [['类型', 'TCP 服务端'], ['监听端口', `${(session.config as any).port}`]]
      : session.kind === 'mqtt-client'
      ? [
          ['类型', 'MQTT 客户端'],
          ['Broker', (session.config as any).url],
          ['订阅', (session.config as any).subscribeTopic || '(无)'],
          ['发布', (session.config as any).publishTopic || '(无)'],
          ['QoS', `${(session.config as any).qos}`],
        ]
      : [['类型', 'UDP'], ['目标', `${(session.config as any).host}:${(session.config as any).port}`]];

  const lines = comm.getLines(session.id).filter((l) => l.dir === 'rx' || l.dir === 'tx');
  const shown = lines.length > 300 ? lines.slice(lines.length - 300) : lines;

  return (
    <div className="mon-session">
      <div className="mon-head">
        <span className={`status-dot ${session.status}`} />
        <b>{session.name}</b>
        <span className="mon-status">{session.statusText}</span>
        <span className="mon-opened">
          {t('打开时长')} {openedAt ? fmtDuration(now - openedAt) : '—'} · RX {b.rx} B · TX {b.tx} B
        </span>
      </div>
      <div className="mon-grid mon-grid-detail">
        {detail.map(([k, v], idx) => (
          <span key={idx} style={idx % 2 === 0 ? { color: 'var(--text-dim)' } : { color: 'var(--text)', fontFamily: 'var(--mono)' }}>
            {k === 'RTS' || k === 'DTR' ? `${t(k)} ${t(v)}` : `${t(k)}: ${t(v)}`}
          </span>
        ))}
      </div>
      <div className="mon-content">
        {shown.length === 0 && <div className="hint">{t('暂无收发内容')}</div>}
        {shown.map((l) => {
          const buf = base64ToBytes(l.b64);
          return (
            <div key={l.key} className={`mon-content-line ${l.dir}`}>
              <span className="mon-ts">{formatTime(l.ts)}</span>
              <span className="mon-dir">{DIR_LABEL[l.dir]}</span>
              <span className="mon-body hex">{bufferToHex(buf)}</span>
              <span className="mon-body asc">{bufferToAscii(buf)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
