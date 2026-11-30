import { useState } from 'react';
import type { CommController } from '../hooks/useComm';
import { useI18n, tr } from '../i18n';

export default function ForwardDrawer({ comm, onClose }: { comm: CommController; onClose: () => void }) {
  const { t } = useI18n();
  const openSessions = comm.sessions.filter((s) => s.status === 'open');
  const nameOf = (id: string) => comm.sessions.find((s) => s.id === id)?.name || id;

  const [srcSel, setSrcSel] = useState('');
  const [tgtSel, setTgtSel] = useState('');
  const [tgtList, setTgtList] = useState<string[]>([]);

  const addTarget = () => {
    if (!tgtSel || tgtList.includes(tgtSel) || tgtSel === srcSel) return;
    setTgtList((p) => [...p, tgtSel]);
    setTgtSel('');
  };

  const addRule = () => {
    if (!srcSel || tgtList.length === 0) return;
    const existing = comm.forwardRules.filter((r) => r.sourceId !== srcSel);
    comm.setForwardRules([...existing, { sourceId: srcSel, targetIds: tgtList }]);
    setSrcSel('');
    setTgtList([]);
  };

  const delRule = (sourceId: string) => {
    comm.setForwardRules(comm.forwardRules.filter((r) => r.sourceId !== sourceId));
  };

  return (
    <div className="drawer-mask" onClick={onClose}>
      <div className="drawer" onClick={(e) => e.stopPropagation()}>
        <button className="icon-btn close" onClick={onClose}>
          ×
        </button>
        <h3>{t('数据转发')}</h3>
        <div className="hint" style={{ marginTop: 0 }}>
          {t('将「源会话」收到的数据，自动发往「目标会话」。典型场景：串口收到数据 → 转发到已连接的 TCP 发走。 仅转发真正收到的数据，且目标需处于打开状态。')}
        </div>

        <div className="row">
          <label>{t('源会话（收到数据后转发）')}</label>
          <select value={srcSel} onChange={(e) => { setSrcSel(e.target.value); setTgtList([]); }}>
            <option value="">{t('— 选择源会话 —')}</option>
            {openSessions.map((s) => (
              <option key={s.id} value={s.id}>{t('{name}（{status}）', { name: s.name, status: s.statusText })}</option>
            ))}
          </select>
          {openSessions.length === 0 && <div className="hint">{t('当前没有已打开的会话，请先在左侧打开会话。')}</div>}
        </div>

        <div className="row">
          <label>{t('目标会话（逐条添加）')}</label>
          <div style={{ display: 'flex', gap: 8 }}>
            <select value={tgtSel} onChange={(e) => setTgtSel(e.target.value)} style={{ flex: 1 }}>
              <option value="">{t('— 选择目标会话 —')}</option>
              {openSessions
                .filter((s) => s.id !== srcSel)
                .map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
            </select>
            <button className="btn sm" onClick={addTarget} disabled={!tgtSel}>{t('添加')}</button>
          </div>
          <div className="tag-row">
            {tgtList.map((id) => (
              <span key={id} className="tag" onClick={() => setTgtList((p) => p.filter((x) => x !== id))}>
                {nameOf(id)} <span className="del2">×</span>
              </span>
            ))}
            {tgtList.length === 0 && <span className="hint">{t('尚未添加目标')}</span>}
          </div>
        </div>

        <div className="row">
          <button className="btn primary" onClick={addRule} disabled={!srcSel || tgtList.length === 0}>
            {t('添加转发规则')}
          </button>
        </div>

        <div className="row">
          <label>{t('当前转发规则')}</label>
          {comm.forwardRules.length === 0 && <div className="hint">{t('暂无规则')}</div>}
          {comm.forwardRules.map((r) => (
            <div key={r.sourceId} className="rule-item">
              <div className="rule-line">
                <b>{nameOf(r.sourceId)}</b> ⇄ {t('转发到：')}{r.targetIds.map(nameOf).join(t('、')) || t('（无）')}
              </div>
              <button className="btn sm danger" onClick={() => delRule(r.sourceId)}>{t('删除')}</button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
