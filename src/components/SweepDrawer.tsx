import { useEffect, useMemo, useState } from 'react';
import type { CommController } from '../hooks/useComm';
import type { SweepPlan } from '../types';
import { useI18n, tr } from '../i18n';
import { bufferToHex } from '../utils/conversions';
import { base64ToBytes } from '../utils/base64';
import { formatTime } from '../utils/timestamp';
import {
  hexValue,
  insertVariableAt,
  previewSweep,
  safeFindVarName,
  templateByteSlots,
} from '../utils/sweep';

const uid = () => `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

/** CSV 单元格：统一加引号并转义内部双引号，避免逗号 / 换行破坏列 */
const csvCell = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;

/** 用户给的原始报文（第 2 字节 \x04 是待扫描变量） */
const EXAMPLE_RAW = '\\x9A\\x04\\x01\\x00\\x0A\\xdd\\[1:calc(1,-1,XOR)]';
/** 点选第 2 字节后自动改写成的模板 */
const EXAMPLE_TPL = '\\x9A\\[1:var(#addr)]\\x01\\x00\\x0A\\xdd\\[1:calc(1,-1,XOR)]';

const emptyPlan = (): SweepPlan => ({
  id: uid(),
  name: tr('扫描方案'),
  text: EXAMPLE_TPL,
  mode: 'ascii',
  varName: 'addr',
  start: 4,
  end: 10,
  step: 1,
  delayMs: 200,
  startDelayMs: 0,
  rounds: 1,
});

/** 数值输入框：允许 0xNN 十六进制写法，失焦或回车时提交 */
function NumInput({
  value,
  onChange,
  disabled,
}: {
  value: number;
  onChange: (n: number) => void;
  disabled?: boolean;
}) {
  const [raw, setRaw] = useState(String(value));
  useEffect(() => setRaw(String(value)), [value]);
  const commit = () => {
    const s = raw.trim();
    const m = /^0x([0-9a-f]+)$/i.exec(s);
    const n = m ? parseInt(m[1], 16) : Number(s);
    if (Number.isFinite(n)) onChange(Math.trunc(n));
    else setRaw(String(value));
  };
  return (
    <input
      type="text"
      value={raw}
      disabled={disabled}
      onChange={(e) => setRaw(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

/** 变量递增扫描发送：把报文某个字节设为变量，按步长逐条发送，校验字段每帧重算。 */
export default function SweepDrawer({ comm, onClose }: { comm: CommController; onClose: () => void }) {
  const { t } = useI18n();
  const [selectedId, setSelectedId] = useState<string>('');
  const [targetId, setTargetId] = useState<string>('');
  const [varWidth, setVarWidth] = useState(1);
  const [littleEndian, setLittleEndian] = useState(false);
  const [msg, setMsg] = useState('');
  const [showRxLearn, setShowRxLearn] = useState(false);

  const plan = comm.sweepPlans.find((p) => p.id === selectedId) || comm.sweepPlans[0] || null;
  const openSessions = comm.sessions.filter((s) => s.status === 'open');
  const target = targetId || openSessions[0]?.id || comm.activeId || '';

  const updatePlan = (next: SweepPlan) => {
    comm.setSweepPlans(comm.sweepPlans.map((p) => (p.id === next.id ? next : p)));
  };
  const patch = (p: Partial<SweepPlan>) => {
    if (plan) updatePlan({ ...plan, ...p });
  };
  const addPlan = () => {
    const p = emptyPlan();
    comm.setSweepPlans([...comm.sweepPlans, p]);
    setSelectedId(p.id);
    setMsg('');
  };
  const delPlan = () => {
    if (!plan) return;
    comm.setSweepPlans(comm.sweepPlans.filter((p) => p.id !== plan.id));
    setSelectedId('');
  };

  const slots = useMemo(() => {
    if (!plan) return [];
    try {
      return templateByteSlots(plan.text, plan.mode, true);
    } catch {
      return [];
    }
  }, [plan?.text, plan?.mode]);

  const preview = useMemo(() => {
    if (!plan) return { values: [] as number[], frames: [] as Uint8Array[], total: 0, error: '' };
    return previewSweep(plan.text, plan.mode, plan.start, plan.end, plan.step, plan.varName, 6);
  }, [plan?.text, plan?.mode, plan?.start, plan?.end, plan?.step, plan?.varName]);

  // 模板名探测发生在渲染期：必须用安全版本，用户敲到一半的 \[ 字段不应击穿 React 树
  const templateName = plan ? safeFindVarName(plan.text) : null;
  const nameMismatch = !!plan && !!templateName && templateName !== plan.varName;

  const pickByte = (offset: number) => {
    if (!plan) return;
    try {
      const text = insertVariableAt(plan.text, plan.mode, offset, varWidth, plan.varName, littleEndian);
      updatePlan({ ...plan, text });
      setMsg(t('已把字节 {i} 设为变量 #{name}', { i: offset, name: plan.varName }));
    } catch (err: any) {
      setMsg(String(err?.message || err));
    }
  };

  // 从当前目标会话近期收到的帧里挑一帧，直接改写成 \xHH 形式的原始模板
  const rxFrames = useMemo(() => {
    if (!target) return [] as { ts: number; b64: string; hex: string }[];
    return comm
      .getLines(target)
      .filter((l) => l.dir === 'rx')
      .slice(-20)
      .reverse()
      .map((l) => ({ ts: l.ts, b64: l.b64, hex: bufferToHex(base64ToBytes(l.b64)) }));
    // linesVersion 变化代表有新数据，需要重新取一次（getLines 读的是 ref）
  }, [target, comm.linesVersion]);

  const importRxFrame = (b64: string) => {
    const bytes = base64ToBytes(b64);
    const text = Array.from(bytes, (b) => `\\x${b.toString(16).toUpperCase().padStart(2, '0')}`).join('');
    patch({ text, mode: 'ascii' });
    setShowRxLearn(false);
    setMsg(t('已导入 {n} 字节原始帧，请点选变量字节，并把末尾校验字节替换为动态校验字段', { n: bytes.length }));
  };

  const exportResults = () => {
    const rows = comm.sweepResults;
    if (!rows.length) return;
    const head = [
      t('时间'), t('方案'), t('会话'), t('轮次'), t('序号'),
      t('变量值'), t('实际帧 (HEX)'), t('结果'), t('说明'),
    ];
    const body = rows.map((r) => [
      new Date(r.ts).toISOString(), r.planName, r.sessionName, r.round,
      `${r.index}/${r.total}`, hexValue(r.value), r.frameHex,
      r.ok ? t('成功') : t('失败'), r.message,
    ]);
    const csv = [head, ...body].map((row) => row.map(csvCell).join(',')).join('\r\n');
    // BOM 让 Excel 直接以 UTF-8 打开中文表头
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sweep_${(plan?.name || 'result').replace(/[\\/:*?"<>|]/g, '_')}_${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const start = async () => {
    if (!plan) return;
    if (!target) {
      setMsg(t('请先选择目标会话（需已打开）'));
      return;
    }
    setMsg('');
    const res = await comm.startSweep(plan.id, target);
    if (!res.ok) setMsg(res.message || t('启动失败'));
  };

  return (
    <div className="drawer-mask" onClick={onClose}>
      <div className="drawer wide" onClick={(e) => e.stopPropagation()}>
        <button className="icon-btn close" onClick={onClose} title={t('关闭')}>
          ×
        </button>
        <h3>{t('变量递增扫描发送')}</h3>
        <div className="hint" style={{ marginTop: 0 }}>
          {t('在报文里指定一个变量字节，按「起始值 → 最大值」逐条发送，每条之间有延时。模板中的校验字段会基于替换后的字节重新计算。')}
        </div>

        <div className="row">
          <label>{t('方案')}</label>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <select value={plan?.id || ''} onChange={(e) => setSelectedId(e.target.value)} style={{ flex: 1, minWidth: 160 }}>
              <option value="">{t('— 选择方案 —')}</option>
              {comm.sweepPlans.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <button className="btn sm" onClick={addPlan}>{t('+ 新建')}</button>
            <button className="btn sm danger" onClick={delPlan} disabled={!plan}>{t('删除')}</button>
            <button
              className="btn sm"
              onClick={() => {
                if (!plan) return addPlan();
                updatePlan({ ...plan, text: EXAMPLE_RAW, mode: 'ascii', varName: 'addr', start: 4, end: 10, step: 1 });
                setMsg(t('已载入原始示例，请点选第 2 个字节（\\x04）设为变量'));
              }}
            >
              {t('载入原始示例')}
            </button>
            <button className="btn sm" onClick={() => setShowRxLearn((v) => !v)} disabled={!target}>
              {t('从接收历史学习')}
            </button>
          </div>
        </div>

        {plan && (
          <>
            <div className="row">
              <label>{t('方案名称')}</label>
              <input value={plan.name} onChange={(e) => patch({ name: e.target.value })} />
            </div>

            <div className="row">
              <label>
                {t('报文模板')} · {t('格式')}
                <span className="toggle inline" style={{ marginLeft: 8 }}>
                  <button className={plan.mode === 'ascii' ? 'on' : ''} onClick={() => patch({ mode: 'ascii' })}>ASCII</button>
                  <button className={plan.mode === 'hex' ? 'on' : ''} onClick={() => patch({ mode: 'hex' })}>HEX</button>
                </span>
              </label>
              <textarea value={plan.text} onChange={(e) => patch({ text: e.target.value })} spellCheck={false} />
              <div className="hint">
                {t('变量字段语法：\\[N:var(#name)]（大端）/ \\[N:re(var(#name))]（小端）；校验字段照常写 \\[N:calc(...)]。')}
              </div>
              {showRxLearn && (
                <div className="sweep-rx-learn">
                  <div className="hint" style={{ marginTop: 8 }}>
                    {t('从接收历史学习帧模板：点击一帧即可导入为 \\xHH 原始模板（最近 {n} 条）', { n: rxFrames.length })}
                  </div>
                  {rxFrames.length === 0 ? (
                    <div className="hint">{t('目标会话暂无接收数据')}</div>
                  ) : (
                    <div className="sweep-rx-list">
                      {rxFrames.map((f, i) => (
                        <button key={`${f.ts}-${i}`} className="sweep-rx-item" onClick={() => importRxFrame(f.b64)}>
                          <span className="sweep-rx-ts">{formatTime(f.ts)}</span>
                          <code>{f.hex}</code>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="row">
              <label>
                {t('字节预览（点选一个字节设为变量）')} · {t('宽度')}
                <select
                  value={varWidth}
                  onChange={(e) => setVarWidth(Number(e.target.value))}
                  style={{ width: 70, marginLeft: 8 }}
                >
                  {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
                <label className="checkbox-line inline" style={{ marginLeft: 10 }}>
                  <input type="checkbox" checked={littleEndian} onChange={(e) => setLittleEndian(e.target.checked)} />
                  {t('小端')}
                </label>
              </label>
              <div className="sweep-slots">
                {slots.length === 0 && <span className="hint">{t('模板解析失败，请检查 \\xHH 转义或字段语法')}</span>}
                {slots.map((s) => (
                  <button
                    key={s.offset}
                    className={`sweep-slot ${s.byte === null ? 'var' : ''}`}
                    title={t('字节 {i} · 点击设为变量', { i: s.offset })}
                    onClick={() => pickByte(s.offset)}
                  >
                    <span className="slot-idx">{s.offset}</span>
                    <span className="slot-val">{s.byte === null ? 'VAR' : `\\x${s.byte.toString(16).toUpperCase().padStart(2, '0')}`}</span>
                  </button>
                ))}
              </div>
              <div className="hint">
                {templateName
                  ? t('当前变量字段：#{name}', { name: templateName })
                  : t('尚未设置变量字段：点选上方任意一个字节即可自动生成')}
              </div>
              {nameMismatch && (
                <div className="hint" style={{ color: 'var(--err)' }}>
                  {t('变量名不一致：模板为 #{tpl}，方案设置为 #{plan}', { tpl: templateName || '', plan: plan.varName })}
                </div>
              )}
            </div>

            <div className="num-grid">
              <div><label>{t('变量名 (#)')}</label><input value={plan.varName} onChange={(e) => patch({ varName: e.target.value.replace(/[^A-Za-z0-9_-]/g, '') })} /></div>
              <div><label>{t('起始值')}</label><NumInput value={plan.start} onChange={(n) => patch({ start: n })} /></div>
              <div><label>{t('最大值')}</label><NumInput value={plan.end} onChange={(n) => patch({ end: n })} /></div>
              <div><label>{t('步长')}</label><NumInput value={plan.step} onChange={(n) => patch({ step: n })} /></div>
              <div><label>{t('每条延时 (ms)')}</label><NumInput value={plan.delayMs} onChange={(n) => patch({ delayMs: n })} /></div>
              <div><label>{t('开始前等待 (ms)')}</label><NumInput value={plan.startDelayMs} onChange={(n) => patch({ startDelayMs: n })} /></div>
              <div><label>{t('整轮重复次数')}</label><NumInput value={plan.rounds} onChange={(n) => patch({ rounds: n })} /></div>
            </div>
            <div className="hint">{t('数值支持十进制与 0xNN 十六进制（如 0x0A）。到最大值本轮即停止；重复次数 > 1 时整轮循环。')}</div>

            <div className="row" style={{ marginTop: 14 }}>
              <label>{t('帧预览（前 {n} 帧，含重算后的校验）', { n: 6 })}</label>
              {preview.error ? (
                <div className="hint" style={{ color: 'var(--err)' }}>{preview.error}</div>
              ) : (
                <div className="sweep-preview">
                  {preview.frames.map((f, i) => (
                    <div key={i} className="sweep-frame">
                      <span className="sweep-frame-val">{t('变量 = {v}', { v: hexValue(preview.values[i]) })}</span>
                      <code>{bufferToHex(f)}</code>
                    </div>
                  ))}
                  <div className="hint">{t('共 {n} 帧 / 轮', { n: preview.total })}</div>
                </div>
              )}
            </div>

            <div className="row">
              <label>{t('目标会话（需已打开）')}</label>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <select value={target} onChange={(e) => setTargetId(e.target.value)} style={{ flex: 1, minWidth: 180 }}>
                  <option value="">{t('— 选择会话 —')}</option>
                  {comm.sessions.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}{s.status === 'open' ? '' : t('（未打开）')}</option>
                  ))}
                </select>
                <button className="btn sm primary" onClick={start} disabled={comm.sweepRunning || !plan}>
                  {t('开始扫描')}
                </button>
                <button className="btn sm danger" onClick={() => comm.stopSweep()} disabled={!comm.sweepRunning}>
                  {t('停止')}
                </button>
              </div>
              <div className="hint">{comm.sweepProgress || t('未运行')}</div>
              {msg && <div className="hint" style={{ color: 'var(--accent)' }}>{msg}</div>}
            </div>

            <div className="row">
              <label>{t('扫描结果')} · {t('共 {n} 条记录', { n: comm.sweepResults.length })}</label>
              <div style={{ display: 'flex', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
                <button className="btn sm" onClick={exportResults} disabled={!comm.sweepResults.length}>
                  {t('导出 CSV')}
                </button>
                <button className="btn sm danger" onClick={() => comm.clearSweepResults()} disabled={!comm.sweepResults.length}>
                  {t('清空结果')}
                </button>
              </div>
              {comm.sweepResults.length === 0 ? (
                <div className="hint">{t('尚无扫描结果，开始一次扫描后可在此回看并导出 CSV。')}</div>
              ) : (
                <div className="sweep-results">
                  {comm.sweepResults.slice(-20).reverse().map((r, i) => (
                    <div key={`${r.ts}-${i}`} className={`sweep-result ${r.ok ? '' : 'bad'}`}>
                      <span className="sweep-rx-ts">{formatTime(r.ts)}</span>
                      <span>{t('第 {r} 轮', { r: r.round })} · {hexValue(r.value)}</span>
                      <code>{r.frameHex || '—'}</code>
                      <span className={r.ok ? 'ok' : 'bad'}>{r.ok ? t('成功') : t('失败')}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
