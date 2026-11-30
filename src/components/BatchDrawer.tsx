import { useState } from 'react';
import type { CommController } from '../hooks/useComm';
import type { BatchPlan, BatchStep } from '../types';
import BatchImportExport from './BatchImportExport';
import { useI18n, tr } from '../i18n';

const uid = () => `b_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

const emptyStep = (): BatchStep => ({
  id: uid(),
  name: tr('命令'),
  text: '',
  mode: 'hex',
  delayMs: 0,
  repeat: 1,
  intervalMs: 100,
});

const emptyPlan = (): BatchPlan => ({ id: uid(), name: tr('批量方案 {time}', { time: new Date().toLocaleTimeString('zh-CN') }), steps: [] });

export default function BatchDrawer({ comm, onClose }: { comm: CommController; onClose: () => void }) {
  const { t } = useI18n();
  const [selectedId, setSelectedId] = useState<string>('');
  const [targetId, setTargetId] = useState<string>('');
  const [editStepId, setEditStepId] = useState<string | null>(null);

  const plan = comm.batchPlans.find((p) => p.id === selectedId) || comm.batchPlans[0] || null;
  const openSessions = comm.sessions.filter((s) => s.status === 'open');
  const target = targetId || openSessions[0]?.id || '';

  const updatePlan = (next: BatchPlan) => {
    comm.setBatchPlans(comm.batchPlans.map((p) => (p.id === next.id ? next : p)));
  };
  const addPlan = () => {
    const p = emptyPlan();
    comm.setBatchPlans([...comm.batchPlans, p]);
    setSelectedId(p.id);
  };
  const delPlan = () => {
    if (!plan) return;
    comm.setBatchPlans(comm.batchPlans.filter((p) => p.id !== plan.id));
    setSelectedId('');
  };
  const renamePlan = (name: string) => {
    if (plan) updatePlan({ ...plan, name });
  };
  const addStep = () => {
    if (!plan) return;
    updatePlan({ ...plan, steps: [...plan.steps, emptyStep()] });
  };
  const updateStep = (step: BatchStep) => {
    if (!plan) return;
    updatePlan({ ...plan, steps: plan.steps.map((s) => (s.id === step.id ? step : s)) });
  };
  const delStep = (id: string) => {
    if (!plan) return;
    updatePlan({ ...plan, steps: plan.steps.filter((s) => s.id !== id) });
    if (editStepId === id) setEditStepId(null);
  };
  const moveStep = (index: number, delta: number) => {
    if (!plan) return;
    const to = index + delta;
    if (to < 0 || to >= plan.steps.length) return;
    const steps = [...plan.steps];
    [steps[index], steps[to]] = [steps[to], steps[index]];
    updatePlan({ ...plan, steps });
  };

  const start = () => {
    if (plan && target) void comm.startBatch(plan.id, target);
  };

  const importSteps = (texts: string[]) => {
    if (!plan) return;
    const steps: BatchStep[] = texts.map((txt) => ({
      ...emptyStep(),
      name: txt.length > 12 ? txt.slice(0, 12) + '…' : txt || t('命令'),
      text: txt,
      mode: 'ascii',
    }));
    updatePlan({ ...plan, steps: [...plan.steps, ...steps] });
  };
  const importPlan = (p: BatchPlan) => {
    const fresh: BatchPlan = {
      ...p,
      id: uid(),
      name: t('{name}（导入）', { name: p.name }),
      steps: (p.steps || []).map((s) => ({ ...s, id: uid() })),
    };
    comm.setBatchPlans([...comm.batchPlans, fresh]);
    setSelectedId(fresh.id);
  };

  return (
    <div className="drawer-mask" onClick={onClose}>
      <div className="drawer wide" onClick={(e) => e.stopPropagation()}>
        <button className="icon-btn close" onClick={onClose}>
          ×
        </button>
        <h3>{t('批量发送')}</h3>
        <div className="hint" style={{ marginTop: 0 }}>
          {t('按顺序发送多条命令。每条命令支持「发送前延时」「重复次数」「重复间隔」。支持动态校验字段。')}
        </div>

        <div className="row">
          <label>{t('方案')}</label>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <select value={plan?.id || ''} onChange={(e) => setSelectedId(e.target.value)} style={{ flex: 1 }}>
              <option value="">{t('— 选择方案 —')}</option>
              {comm.batchPlans.map((p) => (
                <option key={p.id} value={p.id}>{t('{name}（{n} 步）', { name: p.name, n: p.steps.length })}</option>
              ))}
            </select>
            <button className="btn sm" onClick={addPlan}>{t('+ 新建')}</button>
            <button className="btn sm danger" onClick={delPlan} disabled={!plan}>{t('删除')}</button>
          </div>
          {plan && (
            <input
              style={{ marginTop: 8 }}
              value={plan.name}
              onChange={(e) => renamePlan(e.target.value)}
              placeholder={t('方案名称')}
            />
          )}
          <BatchImportExport
            history={comm.history}
            currentPlan={plan}
            onImportSteps={importSteps}
            onImportPlan={importPlan}
          />
        </div>

        {plan && (
          <>
            <div className="row">
              <label>{t('目标会话（需已打开）')}</label>
              <select value={target} onChange={(e) => setTargetId(e.target.value)}>
                {openSessions.length === 0 && <option value="">{t('— 无可发送会话 —')}</option>}
                {openSessions.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
              <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                <button className="btn primary" onClick={start} disabled={comm.batchRunning || !target || !plan.steps.length}>
                  {comm.batchRunning ? t('执行中…') : t('▶ 开始发送')}
                </button>
                <button className="btn danger" onClick={comm.stopBatch} disabled={!comm.batchRunning}>
                  {t('■ 停止')}
                </button>
              </div>
              {comm.batchProgress && <div className="batch-progress">{comm.batchProgress}</div>}
            </div>

            <div className="row">
              <label>{t('步骤（{n}）', { n: plan.steps.length })}</label>
              {plan.steps.length === 0 && <div className="hint">{t('尚无步骤，点击下方「+ 添加命令」')}</div>}
              {plan.steps.map((step, i) =>
                editStepId === step.id ? (
                  <div key={step.id} className="batch-step editing">
                    <div className="ar-grid">
                      <div className="ar-field">
                        <label>{t('名称')}</label>
                        <input value={step.name} onChange={(e) => updateStep({ ...step, name: e.target.value })} />
                      </div>
                      <div className="ar-field">
                        <label>{t('格式')}</label>
                        <div className="toggle">
                          <button className={step.mode === 'ascii' ? 'on' : ''} onClick={() => updateStep({ ...step, mode: 'ascii' })}>ASCII</button>
                          <button className={step.mode === 'hex' ? 'on' : ''} onClick={() => updateStep({ ...step, mode: 'hex' })}>HEX</button>
                        </div>
                      </div>
                      <div className="ar-field span2">
                        <label>{t('命令内容（支持 \\[N:...] 动态校验）')}</label>
                        <textarea rows={3} className="pattern-input" value={step.text} onChange={(e) => updateStep({ ...step, text: e.target.value })} />
                      </div>
                      <div className="ar-field">
                        <label>{t('发送前延时 (ms)')}</label>
                        <input type="number" min={0} value={step.delayMs} onChange={(e) => updateStep({ ...step, delayMs: Math.max(0, Number(e.target.value) || 0) })} />
                      </div>
                      <div className="ar-field">
                        <label>{t('重复次数')}</label>
                        <input type="number" min={1} value={step.repeat} onChange={(e) => updateStep({ ...step, repeat: Math.max(1, Number(e.target.value) || 1) })} />
                      </div>
                      <div className="ar-field span2">
                        <label>{t('重复间隔 (ms)')}</label>
                        <input type="number" min={0} value={step.intervalMs} onChange={(e) => updateStep({ ...step, intervalMs: Math.max(0, Number(e.target.value) || 0) })} />
                      </div>
                    </div>
                    <div className="ar-actions">
                      <button className="btn sm primary" onClick={() => setEditStepId(null)}>{t('完成')}</button>
                    </div>
                  </div>
                ) : (
                  <div key={step.id} className="batch-step">
                    <div className="batch-step-head">
                      <b>#{i + 1} {step.name || t('(未命名)')}</b>
                      <span className="tag-mini">{step.mode.toUpperCase()}</span>
                      <span className="tag-mini">{t('延时 {n}ms', { n: step.delayMs })}</span>
                      <span className="tag-mini">{t('×{repeat} · 间隔 {interval}ms', { repeat: step.repeat, interval: step.intervalMs })}</span>
                      <div style={{ marginLeft: 'auto', display: 'flex', gap: 4 }}>
                        <button className="btn sm" onClick={() => moveStep(i, -1)} disabled={i === 0} title={t('上移')}>↑</button>
                        <button className="btn sm" onClick={() => moveStep(i, 1)} disabled={i === plan.steps.length - 1} title={t('下移')}>↓</button>
                        <button className="btn sm" onClick={() => setEditStepId(step.id)}>{t('编辑')}</button>
                        <button className="btn sm danger" onClick={() => delStep(step.id)}>×</button>
                      </div>
                    </div>
                    <div className="rule-code">{step.text || t('(空)')}</div>
                  </div>
                )
              )}
              <button className="btn sm" style={{ alignSelf: 'flex-start', marginTop: 8 }} onClick={addStep}>{t('+ 添加命令')}</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
