import { useMemo, useState } from 'react';
import type { CommController } from '../hooks/useComm';
import type { EnvelopePlan, EnvelopeSegment, EnvelopeSegmentKind } from '../types';
import { CHECKSUM_ALGOS } from '../utils/checksum';
import { parseSendInput } from '../utils/conversions';
import { defaultSegment, previewFrame, SEGMENT_LABEL } from '../utils/envelope';
import { useI18n, tr } from '../i18n';

const uid = () => `e_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

const KINDS: EnvelopeSegmentKind[] = ['literal', 'checksum', 'length', 'counter', 'timestamp'];

const newPlan = (): EnvelopePlan => ({
  id: uid(),
  name: tr('新方案'),
  enabled: false,
  scope: 'manual',
  counter: 0,
  segments: [
    defaultSegment('literal', 'head', uid()),
    defaultSegment('length', 'head', uid()),
    defaultSegment('checksum', 'tail', uid()),
  ],
});

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0').toUpperCase()).join(' ');
const ascii = (b: Uint8Array) => Array.from(b, (x) => (x >= 32 && x <= 126 ? String.fromCharCode(x) : '.')).join('');

export default function EnvelopeDrawer({ comm, onClose }: { comm: CommController; onClose: () => void }) {
  const { t } = useI18n();
  const plans = comm.envelopePlans;
  const [selectedId, setSelectedId] = useState<string | null>(plans.find((p) => p.enabled)?.id ?? plans[0]?.id ?? null);
  const [sample, setSample] = useState('\\x01\\x03\\x00\\x00');
  const [sampleMode, setSampleMode] = useState<'ascii' | 'hex'>('ascii');

  const plan = plans.find((p) => p.id === selectedId) ?? null;

  const patchPlan = (patch: Partial<EnvelopePlan>) => {
    if (!plan) return;
    comm.setEnvelopePlans(plans.map((p) => (p.id === plan.id ? { ...p, ...patch } : p)));
  };

  const patchSegment = (segId: string, patch: Partial<EnvelopeSegment>) => {
    if (!plan) return;
    patchPlan({ segments: plan.segments.map((s) => (s.id === segId ? { ...s, ...patch } : s)) });
  };

  const changeKind = (seg: EnvelopeSegment, kind: EnvelopeSegmentKind) => {
    // 保留位置、启用状态与 id，其余参数重置为该类型的默认值
    const next = { ...defaultSegment(kind, seg.place, seg.id), enabled: seg.enabled };
    patchSegment(seg.id, next);
  };

  const addSegment = (place: 'head' | 'tail') => {
    if (!plan) return;
    patchPlan({ segments: [...plan.segments, defaultSegment('literal', place, uid())] });
  };

  const delSegment = (segId: string) => {
    if (!plan) return;
    patchPlan({ segments: plan.segments.filter((s) => s.id !== segId) });
  };

  const moveSegment = (segId: string, dir: -1 | 1) => {
    if (!plan) return;
    const target = plan.segments.find((s) => s.id === segId);
    if (!target) return;
    // 只在同组（同为帧头 / 同为帧尾）内调整顺序，避免把帧头段挪到帧尾组里
    const same = plan.segments.filter((s) => s.place === target.place);
    const i = same.findIndex((s) => s.id === segId);
    const j = i + dir;
    if (j < 0 || j >= same.length) return;
    [same[i], same[j]] = [same[j], same[i]];
    let k = 0;
    patchPlan({ segments: plan.segments.map((s) => (s.place === target.place ? same[k++] : s)) });
  };

  const preview = useMemo(() => {
    if (!plan) return null;
    try {
      const body = parseSendInput(sample, sampleMode);
      const r = previewFrame(body, plan, plan.counter);
      return { body, ...r, error: '' };
    } catch (err: any) {
      return { error: err?.message || String(err) };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sample, sampleMode, plan]);

  const heads = plan?.segments.filter((s) => s.place === 'head') ?? [];
  const tails = plan?.segments.filter((s) => s.place === 'tail') ?? [];

  const renderSegment = (seg: EnvelopeSegment) => (
    <div className={`env-seg ${seg.enabled ? '' : 'off'}`} key={seg.id}>
      <div className="env-seg-head">
        <label className="cfg-inline" title={t('启用 / 停用该段')}>
          <input type="checkbox" checked={seg.enabled} onChange={(e) => patchSegment(seg.id, { enabled: e.target.checked })} />
        </label>
        <select className="field mid" value={seg.kind} onChange={(e) => changeKind(seg, e.target.value as EnvelopeSegmentKind)}>
          {KINDS.map((k) => (
            <option key={k} value={k}>{t(SEGMENT_LABEL[k])}</option>
          ))}
        </select>
        <span className="env-place">{seg.place === 'head' ? t('帧头') : t('帧尾')}</span>
        <span style={{ flex: 1 }} />
        <button className="btn sm ghost" title={t('上移')} onClick={() => moveSegment(seg.id, -1)}>↑</button>
        <button className="btn sm ghost" title={t('下移')} onClick={() => moveSegment(seg.id, 1)}>↓</button>
        <span className="del2" title={t('删除该段')} onClick={() => delSegment(seg.id)}>×</span>
      </div>

      <div className="env-seg-body">
        {seg.kind === 'literal' && (
          <>
            <input
              className="field"
              style={{ flex: 1, minWidth: 140 }}
              placeholder={t('固定内容，支持 \\xHH \\r \\n 转义；HEX 模式可写 AA 55')}
              value={seg.text ?? ''}
              onChange={(e) => patchSegment(seg.id, { text: e.target.value })}
            />
            <select className="field short" value={seg.mode ?? 'ascii'} onChange={(e) => patchSegment(seg.id, { mode: e.target.value as 'ascii' | 'hex' })}>
              <option value="ascii">ASCII</option>
              <option value="hex">HEX</option>
            </select>
          </>
        )}

        {seg.kind === 'checksum' && (
          <>
            <select className="field mid" value={seg.algo ?? 'crc16-modbus'} onChange={(e) => patchSegment(seg.id, { algo: e.target.value })}>
              {CHECKSUM_ALGOS.map((a) => <option key={a.value} value={a.value}>{t(a.label)}</option>)}
            </select>
            <input className="field short" type="number" min={1} max={8} value={seg.width ?? 2} onChange={(e) => patchSegment(seg.id, { width: Number(e.target.value) })} title={t('输出字节数')} />
            <label className="cfg-inline"><input type="checkbox" checked={!!seg.littleEndian} onChange={(e) => patchSegment(seg.id, { littleEndian: e.target.checked })} /> {t('小端')}</label>
            <label className="cfg-inline">{t('起')}<input className="field short" type="number" min={0} value={seg.rangeStart ?? 0} onChange={(e) => patchSegment(seg.id, { rangeStart: Number(e.target.value) })} /></label>
            <label className="cfg-inline">{t('止')}<input className="field short" type="number" min={-1} value={seg.rangeEnd ?? -1} onChange={(e) => patchSegment(seg.id, { rangeEnd: Number(e.target.value) })} title={t('-1 = 到末尾')} /></label>
          </>
        )}

        {seg.kind === 'length' && (
          <>
            <select className="field mid" value={seg.lengthTarget ?? 'body'} onChange={(e) => patchSegment(seg.id, { lengthTarget: e.target.value as 'body' | 'all' })}>
              <option value="body">{t('统计正文长度')}</option>
              <option value="all">{t('统计已生成全部字节')}</option>
            </select>
            <input className="field short" type="number" min={1} max={8} value={seg.width ?? 1} onChange={(e) => patchSegment(seg.id, { width: Number(e.target.value) })} title={t('输出字节数')} />
            <label className="cfg-inline"><input type="checkbox" checked={!!seg.littleEndian} onChange={(e) => patchSegment(seg.id, { littleEndian: e.target.checked })} /> {t('小端')}</label>
          </>
        )}

        {seg.kind === 'counter' && (
          <>
            <label className="cfg-inline">{t('起')}<input className="field short" type="number" value={seg.counterStart ?? 0} onChange={(e) => patchSegment(seg.id, { counterStart: Number(e.target.value) })} /></label>
            <label className="cfg-inline">{t('步')}<input className="field short" type="number" value={seg.counterStep ?? 1} onChange={(e) => patchSegment(seg.id, { counterStep: Number(e.target.value) })} /></label>
            <label className="cfg-inline">{t('上限')}<input className="field short" type="number" value={seg.counterMax ?? 0} onChange={(e) => patchSegment(seg.id, { counterMax: Number(e.target.value) })} title={t('0 = 不回绕')} /></label>
            <input className="field short" type="number" min={1} max={8} value={seg.width ?? 1} onChange={(e) => patchSegment(seg.id, { width: Number(e.target.value) })} title={t('输出字节数')} />
            <label className="cfg-inline"><input type="checkbox" checked={!!seg.littleEndian} onChange={(e) => patchSegment(seg.id, { littleEndian: e.target.checked })} /> {t('小端')}</label>
          </>
        )}

        {seg.kind === 'timestamp' && (
          <>
            <select className="field short" value={seg.timeUnit ?? 's'} onChange={(e) => patchSegment(seg.id, { timeUnit: e.target.value as 's' | 'ms' })}>
              <option value="s">{t('秒')}</option>
              <option value="ms">{t('毫秒')}</option>
            </select>
            <input className="field short" type="number" min={1} max={8} value={seg.width ?? 4} onChange={(e) => patchSegment(seg.id, { width: Number(e.target.value) })} title={t('输出字节数，毫秒建议 8')} />
            <label className="cfg-inline"><input type="checkbox" checked={!!seg.littleEndian} onChange={(e) => patchSegment(seg.id, { littleEndian: e.target.checked })} /> {t('小端')}</label>
          </>
        )}
      </div>
    </div>
  );

  return (
    <div className="drawer-mask" onClick={onClose}>
      <div className="drawer wide env-drawer" onClick={(e) => e.stopPropagation()}>
        <button className="icon-btn close" onClick={onClose}>×</button>
        <h3>{t('帧封装 · 自定义附加位')}</h3>
        <div className="hint" style={{ marginTop: 0 }}>
          {t('独立于报文内容的「帧头 + 正文 + 帧尾」封装方案。段按顺序拼接，校验 / 长度段默认计算「本段之前已生成的全部字节」。 启用后自动套用到发送框、快捷指令、定时发送；作用域选「含批量发送」时批量步骤同样生效。自动应答回复不会套用。')}
          <b> {t('与发送框内')} <code>\[N:calc()]</code> {t('可叠加，但通常二选一，避免重复校验。')}</b>
        </div>

        <div className="env-layout">
          <div className="env-plans">
            <div className="env-plans-head">
              <b>{t('方案')}</b>
              <button
                className="btn sm primary"
                onClick={() => {
                  const p = newPlan();
                  comm.setEnvelopePlans([...plans, p]);
                  setSelectedId(p.id);
                }}
              >{t('+ 新建')}</button>
            </div>
            {plans.length === 0 && <div className="pop-item">{t('暂无方案，点击「+ 新建」')}</div>}
            {plans.map((p) => (
              <div key={p.id} className={`env-plan ${p.id === selectedId ? 'sel' : ''} ${p.enabled ? 'on' : ''}`} onClick={() => setSelectedId(p.id)}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span className="env-on-dot" title={p.enabled ? t('当前启用') : t('未启用')} />
                  <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</span>
                  <span className="del2" title={t('删除方案')} onClick={(e) => {
                    e.stopPropagation();
                    comm.setEnvelopePlans(plans.filter((x) => x.id !== p.id));
                    if (selectedId === p.id) setSelectedId(null);
                  }}>×</span>
                </div>
                <div className="env-plan-meta">{p.segments.filter((s) => s.enabled).length} {t('段')} · {p.scope === 'all' ? t('含批量') : t('仅手动')}</div>
              </div>
            ))}
          </div>

          <div className="env-editor">
            {!plan ? (
              <div className="pop-item">{t('从左侧选择或新建一个方案')}</div>
            ) : (
              <>
                <div className="env-top">
                  <input className="field" style={{ width: 180 }} value={plan.name} onChange={(e) => patchPlan({ name: e.target.value })} title={t('方案名称')} />
                  <button
                    className={`btn sm ${plan.enabled ? 'danger' : 'primary'}`}
                    onClick={() => comm.setActiveEnvelope(plan.enabled ? null : plan.id)}
                  >
                    {plan.enabled ? t('停用方案') : t('启用此方案')}
                  </button>
                  <select className="field mid" value={plan.scope} onChange={(e) => patchPlan({ scope: e.target.value as 'manual' | 'all' })}>
                    <option value="manual">{t('仅手动 / 快捷 / 定时')}</option>
                    <option value="all">{t('含批量发送')}</option>
                  </select>
                  <span style={{ flex: 1 }} />
                  <span className="env-counter" title={t('当前流水号')}>{t('流水号')} {plan.counter}</span>
                  <button className="btn sm ghost" onClick={() => comm.resetEnvelopeCounter(plan.id)}>{t('重置')}</button>
                </div>

                <div className="env-group">
                  <div className="env-group-title">{t('帧头段（按序拼在正文前）')}<button className="btn sm ghost" onClick={() => addSegment('head')}>{t('+ 添加')}</button></div>
                  {heads.length === 0 && <div className="pop-item">{t('无')}</div>}
                  {heads.map((s) => renderSegment(s))}
                </div>

                <div className="env-group">
                  <div className="env-group-title">{t('帧尾段（按序拼在正文后）')}<button className="btn sm ghost" onClick={() => addSegment('tail')}>{t('+ 添加')}</button></div>
                  {tails.length === 0 && <div className="pop-item">{t('无')}</div>}
                  {tails.map((s) => renderSegment(s))}
                </div>

                <div className="env-preview">
                  <div className="env-group-title">
                    {t('实时预览')}
                    <span style={{ flex: 1 }} />
                    <select className="field short" value={sampleMode} onChange={(e) => setSampleMode(e.target.value as 'ascii' | 'hex')}>
                      <option value="ascii">ASCII</option>
                      <option value="hex">HEX</option>
                    </select>
                  </div>
                  <input className="field" style={{ width: '100%', boxSizing: 'border-box' }} value={sample} onChange={(e) => setSample(e.target.value)} placeholder={t('示例正文')} />
                  {preview?.error ? (
                    <div className="dbg-result bad">{preview.error}</div>
                  ) : preview && 'bytes' in preview ? (
                    <>
                      <div className="env-final">
                        <div><span className="env-k">{t('正文')}</span> <code>{hex(preview.body)}</code></div>
                        <div><span className="env-k">{t('最终帧')}</span> <code className="env-hi">{hex(preview.bytes)}</code></div>
                        <div><span className="env-k">ASCII</span> <code>{ascii(preview.bytes)}</code></div>
                        <div><span className="env-k">{t('总长')}</span> <code>{preview.bytes.length} {t('字节')}</code></div>
                      </div>
                      <div className="env-seg-list">
                        {preview.segments.map((s, i) => (
                          <div key={i} className="env-seg-line">
                            <span className={`env-tag ${s.id === '__body' ? 'body' : s.place}`}>
                              {s.id === '__body' ? t('正文') : s.place === 'head' ? t('头') : t('尾')}
                            </span>
                            <span className="env-tag dim">{s.id === '__body' ? t('输入') : t(SEGMENT_LABEL[s.kind])}</span>
                            <code>{s.hex || t('(空)')}</code>
                          </div>
                        ))}
                      </div>
                    </>
                  ) : null}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
