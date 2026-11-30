import { useEffect, useRef, useState } from 'react';
import type { CommController } from '../hooks/useComm';
import type { SessionKind } from '../types';
import { useI18n } from '../i18n';

const ADD_ITEMS: { kind: SessionKind; label: string; ico: string }[] = [
  { kind: 'serial', label: '串口', ico: '🔌' },
  { kind: 'tcp-client', label: 'TCP 客户端', ico: '🖥' },
  { kind: 'tcp-server', label: 'TCP 服务端', ico: '📡' },
  { kind: 'udp', label: 'UDP', ico: '📨' },
  { kind: 'mqtt-client', label: 'MQTT 客户端', ico: '🌐' },
];

const KIND_ICO: Record<SessionKind, string> = {
  serial: '🔌',
  'tcp-client': '🖥',
  'tcp-server': '📡',
  udp: '📨',
  'mqtt-client': '🌐',
};

export default function Sidebar({
  comm,
  collapsed,
  onToggle,
}: {
  comm: CommController;
  collapsed: boolean;
  onToggle: () => void;
}) {
  const { t } = useI18n();
  const [addOpen, setAddOpen] = useState(false);
  const railRef = useRef<HTMLDivElement>(null);

  // 收起 / 展开切换后关闭「新建会话」浮层，避免它以旧布局残留在窄栏上
  useEffect(() => {
    setAddOpen(false);
  }, [collapsed]);

  // 点击浮层外部收起（不拦截会话按钮自身的点击）
  useEffect(() => {
    if (!addOpen) return;
    const onDown = (e: MouseEvent) => {
      if (railRef.current && !railRef.current.contains(e.target as Node)) setAddOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [addOpen]);

  if (collapsed) {
    return (
      <div className="sidebar collapsed" ref={railRef}>
        <button className="sidebar-toggle" onClick={onToggle} title={t('展开侧栏')} aria-label={t('展开侧栏')}>
          »
        </button>
        <div className="sidebar-rail">
          {comm.sessions.map((s) => (
            <button
              key={s.id}
              className={`rail-item ${s.id === comm.activeId ? 'active' : ''}`}
              title={`${s.name} · ${s.statusText}`}
              onClick={() => comm.setActiveId(s.id)}
            >
              <span className={`status-dot ${s.status}`} />
              <span className="rail-ico">{KIND_ICO[s.kind]}</span>
            </button>
          ))}
          {comm.sessions.length === 0 && <div className="rail-empty">·</div>}
        </div>
        <div className="rail-add-wrap">
          <button
            className={`rail-add ${addOpen ? 'active' : ''}`}
            title={t('新建会话')}
            aria-label={t('新建会话')}
            onClick={() => setAddOpen((v) => !v)}
          >
            +
          </button>
          {addOpen && (
            <div className="rail-flyout">
              {ADD_ITEMS.map((it) => (
                <button
                  key={it.kind}
                  onClick={() => {
                    comm.addSession(it.kind);
                    setAddOpen(false);
                  }}
                >
                  <span className="ico">{it.ico}</span>
                  {t(it.label)}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="sidebar">
      <div className="sidebar-head">
        <div className="section-title">{t('新建会话')}</div>
        <button className="sidebar-toggle" onClick={onToggle} title={t('收起侧栏')} aria-label={t('收起侧栏')}>
          «
        </button>
      </div>
      <div className="add-menu">
        {ADD_ITEMS.map((it) => (
          <button key={it.kind} className="add-btn" onClick={() => comm.addSession(it.kind)}>
            <span className="ico">{it.ico}</span>
            {t(it.label)}
          </button>
        ))}
      </div>
      <div className="section-title">{t('会话列表 ({n})', { n: comm.sessions.length })}</div>
      <div className="session-list">
        {comm.sessions.length === 0 && (
          <div className="sidebar-empty">{t('暂无会话')}</div>
        )}
        {comm.sessions.map((s) => (
          <div
            key={s.id}
            className={`session-item ${s.id === comm.activeId ? 'active' : ''}`}
            onClick={() => comm.setActiveId(s.id)}
          >
            <span className={`status-dot ${s.status}`} />
            <div className="meta">
              <div className="name">
                {KIND_ICO[s.kind]} {s.name}
              </div>
              <div className="sub">{s.statusText}</div>
            </div>
            <button
              className="del"
              title={t('删除会话')}
              onClick={(e) => {
                e.stopPropagation();
                comm.removeSession(s.id);
              }}
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
