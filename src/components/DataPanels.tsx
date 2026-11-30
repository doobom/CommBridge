// 数据视图的折叠工具面板：搜索 / 帧比对 / 速率统计 / 字段解析 / 录制回放 / 文件流发送。
// 全部挂在 DataView 工具栏下，不新增顶栏按钮。
import { useEffect, useMemo, useState } from 'react';
import type { CommController } from '../hooks/useComm';
import type { DebugTools } from '../hooks/useDebugTools';
import type { LogLine, Session } from '../types';
import { useI18n } from '../i18n';
import { base64ToBytes } from '../utils/base64';
import { bufferToAscii, bufferToHex } from '../utils/conversions';
import { filterError, type FilterSpec } from '../utils/logFilter';
import { diffBytes, hexChunks } from '../utils/diff';
import { rateSeries, rateStats, sparklinePath, formatBytesPerSec } from '../utils/rate';
import { DISSECT_PRESETS, dissect, parseFieldDefs } from '../utils/dissect';
import { formatTime } from '../utils/timestamp';
import { collectJsonPaths, jsonPath, jsonValueToString, parseJsonFromBytes } from '../utils/httpJson';
import { checkVariableName, MAX_VARIABLE_VALUE } from '../utils/variables';

const PRESET_LABEL: Record<string, string> = {
  custom: '自定义',
  'modbus-rtu': 'Modbus RTU',
  dlt645: 'DL/T645',
};

// ── 搜索 / 过滤 ──────────────────────────────────────────────────────
export function FilterPanel({
  spec, setSpec, matched, total,
}: {
  spec: FilterSpec;
  setSpec: (s: FilterSpec) => void;
  matched: number;
  total: number;
}) {
  const { t } = useI18n();
  const err = filterError(spec);
  const up = (patch: Partial<FilterSpec>) => setSpec({ ...spec, ...patch });
  return (
    <div className="dv-panel">
      <div className="dv-row">
        <span className="dv-label">{t('搜索')}</span>
        <input
          className="field mid"
          value={spec.query}
          placeholder={t('输入关键词 / HEX 字节 / 正则表达式')}
          onChange={(e) => up({ query: e.target.value })}
        />
        <select className="field short" value={spec.mode} onChange={(e) => up({ mode: e.target.value as FilterSpec['mode'] })}>
          <option value="text">{t('文本')}</option>
          <option value="hex">{t('HEX 字节')}</option>
          <option value="regex">{t('正则')}</option>
        </select>
        <select className="field short" value={spec.dir} onChange={(e) => up({ dir: e.target.value as FilterSpec['dir'] })}>
          <option value="all">{t('全部方向')}</option>
          <option value="rx">RX</option>
          <option value="tx">TX</option>
          <option value="sys">{t('系统')}</option>
        </select>
        <label className="cfg-inline">
          <input type="checkbox" checked={spec.caseSensitive} onChange={(e) => up({ caseSensitive: e.target.checked })} />
          {t('区分大小写')}
        </label>
        <button className="btn sm" onClick={() => setSpec({ query: '', mode: spec.mode, dir: 'all', caseSensitive: false })}>
          {t('清空搜索')}
        </button>
        <span className="dv-hint">{t('匹配 {n} / {total} 行', { n: matched, total })}</span>
      </div>
      {err && <div className="dv-error">{err === 'BAD_REGEX' ? t('正则表达式无效') : t('HEX 查询无效')}</div>}
      <div className="dv-hint">{t('命中内容会在数据区高亮；HEX 模式会自动忽略空格与分隔符。')}</div>
    </div>
  );
}

// ── 帧比对 ───────────────────────────────────────────────────────────
export function ComparePanel({
  a, b, onSwap, onClear,
}: {
  a: LogLine | null;
  b: LogLine | null;
  onSwap: () => void;
  onClear: () => void;
}) {
  const { t } = useI18n();
  const result = useMemo(() => {
    if (!a || !b) return null;
    const ba = base64ToBytes(a.b64);
    const bb = base64ToBytes(b.b64);
    const d = diffBytes(ba, bb);
    return { ba, bb, d, ca: hexChunks(ba, d.aMarks), cb: hexChunks(bb, d.bMarks) };
  }, [a, b]);
  return (
    <div className="dv-panel">
      <div className="dv-row">
        <button className="btn sm" onClick={onSwap} disabled={!a || !b}>{t('交换 A / B')}</button>
        <button className="btn sm" onClick={onClear}>{t('清空选择')}</button>
        <span className="dv-hint">{t('在数据区依次点击两条日志，作为帧 A 与帧 B。')}</span>
      </div>
      {!result ? (
        <div className="dv-hint">{t('尚未选中两帧')}</div>
      ) : (
        <>
          <div className="dv-row dv-summary">
            <span>{t('相同字节')} <b>{result.d.same}</b></span>
            <span>{t('差异字节')} <b>{result.d.changed}</b></span>
            <span>{t('仅 A 有')} <b>{result.d.onlyA}</b></span>
            <span>{t('仅 B 有')} <b>{result.d.onlyB}</b></span>
            <span>{t('长度')} <b>{result.ba.length} / {result.bb.length}</b></span>
          </div>
          <div className="dv-diff-row">
            <span className="dv-diff-tag">A</span>
            <code>{result.ca.map((c, i) => <span key={i} className={c.hit ? 'hit' : ''}>{c.text}</span>)}</code>
          </div>
          <div className="dv-diff-row">
            <span className="dv-diff-tag">B</span>
            <code>{result.cb.map((c, i) => <span key={i} className={c.hit ? 'hit' : ''}>{c.text}</span>)}</code>
          </div>
        </>
      )}
    </div>
  );
}

// ── 速率与稳定性统计 ─────────────────────────────────────────────────
export function StatsPanel({ lines }: { lines: LogLine[] }) {
  const { t } = useI18n();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((v) => v + 1), 1000);
    return () => clearInterval(id);
  }, []);
  const lenOf = (l: LogLine) => base64ToBytes(l.b64).length;
  // tick 只用于让「最近 30 秒」窗口随时间推进，避免静止时曲线不滚动
  const series = useMemo(() => rateSeries(lines, lenOf, 500, 30_000), [lines, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const stats = useMemo(() => rateStats(lines, lenOf, series), [lines, series]); // eslint-disable-line react-hooks/exhaustive-deps
  const rxPath = sparklinePath(series.map((s) => s.rx), 600, 64);
  const txPath = sparklinePath(series.map((s) => s.tx), 600, 64);
  return (
    <div className="dv-panel">
      <div className="dv-row">
        <span className="dv-label">{t('收发速率')}</span>
        <span className="dv-legend rx">■ RX {formatBytesPerSec(series.length ? series[series.length - 1].rx : 0)}</span>
        <span className="dv-legend tx">■ TX {formatBytesPerSec(series.length ? series[series.length - 1].tx : 0)}</span>
        <span className="dv-hint">{t('最近 30 秒 · 每格 500ms')}</span>
      </div>
      <svg className="dv-chart" viewBox="0 0 600 64" preserveAspectRatio="none">
        <polyline points={rxPath} fill="none" stroke="var(--rx)" strokeWidth="1.5" />
        <polyline points={txPath} fill="none" stroke="var(--tx)" strokeWidth="1.5" />
      </svg>
      <div className="dv-grid">
        <div>{t('接收字节')}<b>{stats.rxBytes}</b></div>
        <div>{t('发送字节')}<b>{stats.txBytes}</b></div>
        <div>{t('接收帧')}<b>{stats.rxFrames}</b></div>
        <div>{t('发送帧')}<b>{stats.txFrames}</b></div>
        <div>{t('系统行')}<b>{stats.sysLines}</b></div>
        <div>{t('峰值 RX')}<b>{formatBytesPerSec(stats.peakRx)}</b></div>
        <div>{t('峰值 TX')}<b>{formatBytesPerSec(stats.peakTx)}</b></div>
        <div>{t('时长')}<b>{(stats.durationMs / 1000).toFixed(1)} s</b></div>
        <div>{t('最小帧间隔')}<b>{stats.minGapMs === null ? '-' : `${stats.minGapMs} ms`}</b></div>
        <div>{t('平均帧间隔')}<b>{stats.avgGapMs === null ? '-' : `${stats.avgGapMs.toFixed(1)} ms`}</b></div>
        <div>{t('最大帧间隔')}<b>{stats.maxGapMs === null ? '-' : `${stats.maxGapMs} ms`}</b></div>
        <div>{t('首帧')}<b>{stats.firstTs === null ? '-' : formatTime(stats.firstTs, true)}</b></div>
      </div>
    </div>
  );
}

// ── 轻量协议字段解析（支持保存多套自定义模板 + 别名）────────────────────
export function DissectPanel({ focus, comm }: { focus: LogLine | null; comm: CommController }) {
  const { t } = useI18n();
  const [alias, setAlias] = useState('');
  const [msg, setMsg] = useState('');
  const selectedPlan = comm.dissectPlans.find((p) => p.id === comm.activeDissectId) || null;
  const selection = comm.activeDissectId ? `plan:${comm.activeDissectId}` : `preset:${comm.dissectPreset}`;
  const dirty = !!selectedPlan && selectedPlan.text !== comm.dissectDef;

  // 切换 / 重命名模板时把别名输入框同步到该模板；不在此清空提示语，
  // 否则「另存为」后的成功提示会被紧随其后的 effect 冲掉。
  useEffect(() => {
    setAlias(selectedPlan?.name || '');
  }, [comm.activeDissectId, selectedPlan?.name]);

  const { fields, skipped } = useMemo(() => parseFieldDefs(comm.dissectDef), [comm.dissectDef]);
  const bytes = useMemo(() => (focus ? base64ToBytes(focus.b64) : null), [focus]);
  const parsed = useMemo(() => (bytes ? dissect(bytes, fields) : []), [bytes, fields]);

  const onSelect = (v: string) => {
    setMsg('');
    if (v.startsWith('plan:')) comm.selectDissectPlan(v.slice(5));
    else comm.selectDissectPreset(v.slice(7));
  };

  const doSaveAs = () => {
    const name = alias.trim() || `${t('自定义')} ${comm.dissectPlans.length + 1}`;
    comm.saveDissectPlan(name, comm.dissectDef, selectedPlan ? undefined : comm.dissectPreset);
    setMsg(t('已另存为「{name}」', { name }));
  };
  const doSave = () => {
    if (!selectedPlan) return;
    comm.updateDissectPlan(selectedPlan.id, { text: comm.dissectDef });
    setMsg(t('已保存到「{name}」', { name: selectedPlan.name }));
  };
  const doRename = () => {
    if (!selectedPlan || !alias.trim()) return;
    comm.updateDissectPlan(selectedPlan.id, { name: alias.trim() });
    setMsg(t('别名已更新'));
  };
  const doDelete = () => {
    if (!selectedPlan) return;
    comm.deleteDissectPlan(selectedPlan.id);
    setMsg(t('已删除模板'));
  };

  return (
    <div className="dv-panel dv-dissect">
      <div className="dv-row dv-plan-row">
        <span className="dv-label">{t('解析模板')}</span>
        <select className="field mid" value={selection} onChange={(e) => onSelect(e.target.value)}>
          <optgroup label={t('预置模板')}>
            {DISSECT_PRESETS.map((p) => (
              <option key={p.id} value={`preset:${p.id}`}>{t(PRESET_LABEL[p.id])}</option>
            ))}
          </optgroup>
          {comm.dissectPlans.length > 0 && (
            <optgroup label={t('已保存模板')}>
              {comm.dissectPlans.map((p) => (
                <option key={p.id} value={`plan:${p.id}`}>{p.name}</option>
              ))}
            </optgroup>
          )}
        </select>
        <input
          className="field short"
          value={alias}
          placeholder={t('输入别名…')}
          title={t('输入别名…')}
          onChange={(e) => setAlias(e.target.value)}
        />
        <button className="btn sm primary" onClick={doSaveAs}>{t('另存为')}</button>
        <button className="btn sm" onClick={doSave} disabled={!selectedPlan}>{t('保存')}</button>
        <button className="btn sm" onClick={doRename} disabled={!selectedPlan || !alias.trim()}>{t('重命名')}</button>
        <button className="btn sm danger" onClick={doDelete} disabled={!selectedPlan}>{t('删除')}</button>
        {dirty && <span className="dv-tag-dirty">{t('已修改（未保存）')}</span>}
        <span className="dv-hint">{t('已保存 {n} 套模板', { n: comm.dissectPlans.length })}</span>
      </div>
      <div className="dv-hint">
        {t('输入别名后可另存为自定义模板；保存的模板随配置持久化，切换会话或重启都不会丢失。')}
      </div>
      {msg && <div className="dv-msg">{msg}</div>}
      <div className="dv-hint">{t('每行格式：name,offset,length,type,endian,radix；偏移为负数表示从帧尾倒数。')}</div>
      <div className="dv-dissect-body">
        <textarea
          className="dv-def"
          spellCheck={false}
          value={comm.dissectDef}
          onChange={(e) => comm.setDissectDef(e.target.value)}
        />
        <div className="dv-fields">
          {!focus ? (
            <div className="dv-hint">{t('点击数据区任意一行，即可查看该帧的字段解析结果。')}</div>
          ) : (
            <>
              <div className="dv-row">
                <span className="dv-label">{t('当前帧')}</span>
                <code>{formatTime(focus.ts, true)} · {bytes?.length || 0} {t('字节')}</code>
              </div>
              <table className="dv-table">
                <thead><tr><th>{t('字段')}</th><th>{t('偏移')}</th><th>{t('长度')}</th><th>{t('原始 HEX')}</th><th>{t('值')}</th></tr></thead>
                <tbody>
                  {parsed.map((f, i) => (
                    <tr key={`${f.name}_${i}`} className={f.error ? 'bad' : ''}>
                      <td>{f.name}</td>
                      <td>{f.offset}</td>
                      <td>{f.length}</td>
                      <td><code>{f.rawHex || '-'}</code></td>
                      <td><code>{f.error ? t('越界') : f.value}</code></td>
                    </tr>
                  ))}
                  {parsed.length === 0 && <tr><td colSpan={5}>{t('没有有效字段定义')}</td></tr>}
                </tbody>
              </table>
            </>
          )}
          {skipped > 0 && <div className="dv-error">{t('已忽略 {n} 行无效定义', { n: skipped })}</div>}
        </div>
      </div>
    </div>
  );
}

// ── 录制 / 回放 ──────────────────────────────────────────────────────
export function ReplayPanel({ tools }: { tools: DebugTools }) {
  const { t } = useI18n();
  return (
    <div className="dv-panel">
      <div className="dv-row">
        <button className="btn sm primary" onClick={tools.startRecord} disabled={tools.recording}>
          ● {t('开始录制')}
        </button>
        <button className="btn sm" onClick={tools.stopRecord} disabled={!tools.recording}>
          ■ {t('停止录制')}
        </button>
        <span className="dv-hint">{t('已录制 {n} 帧', { n: tools.recordCount })}</span>
      </div>
      <div className="dv-row">
        <button className="btn sm" onClick={tools.saveRecord} disabled={!tools.clip}>{t('保存录制')}</button>
        <button className="btn sm" onClick={tools.loadRecord}>{t('载入录制')}</button>
        <span className="dv-hint">{tools.clipName || t('尚未载入录制文件')}</span>
      </div>
      <div className="dv-row">
        <button className="btn sm primary" onClick={tools.playRecord} disabled={!tools.clip || tools.replayRunning}>
          ▶ {t('按原节奏回放')}
        </button>
        <button className="btn sm" onClick={tools.stopReplay} disabled={!tools.replayRunning}>{t('停止回放')}</button>
        <label>{t('倍速')}</label>
        <select className="field short" value={tools.speed} onChange={(e) => tools.setSpeed(Number(e.target.value))}>
          {[0.25, 0.5, 1, 2, 4, 8].map((s) => <option key={s} value={s}>{s}x</option>)}
        </select>
        <span className="dv-hint">{tools.replayProgress || '-'}</span>
      </div>
      <div className="dv-hint">{t('回放时 TX 帧按原始时间间隔真实发出，RX 帧仅本地重现为标记 replay 的行。')}</div>
      {tools.message && <div className="dv-msg">{tools.message}</div>}
    </div>
  );
}

// ── 文件 / 二进制流发送 ──────────────────────────────────────────────
export function FilePanel({ tools }: { tools: DebugTools }) {
  const { t } = useI18n();
  return (
    <div className="dv-panel">
      <div className="dv-row">
        <button className="btn sm" onClick={tools.pickBinary}>{t('选择文件…')}</button>
        <span className="dv-hint">{tools.file ? `${tools.file.name} · ${tools.file.size} B` : t('尚未选择文件')}</span>
      </div>
      <div className="dv-row">
        <label>{t('分块大小')}</label>
        <input className="field short" type="number" min={1} max={1048576} value={tools.chunkSize}
          onChange={(e) => tools.setChunkSize(Number(e.target.value) || 1024)} />
        <span className="dv-hint">B</span>
        <label>{t('块间隔')}</label>
        <input className="field short" type="number" min={0} max={60000} value={tools.intervalMs}
          onChange={(e) => tools.setIntervalMs(Number(e.target.value) || 0)} />
        <span className="dv-hint">ms</span>
        <button className="btn sm primary" onClick={tools.startFileSend} disabled={!tools.file || tools.fileSending}>
          ▶ {t('开始发送')}
        </button>
        <button className="btn sm" onClick={tools.stopFileSend} disabled={!tools.fileSending}>{t('停止')}</button>
      </div>
      <div className="dv-row"><span className="dv-hint">{tools.fileProgress || '-'}</span></div>
      <div className="dv-hint">{t('文件由主进程按块读取，逐块复用当前会话的发送通道；过程中可随时停止。')}</div>
      {tools.message && <div className="dv-msg">{tools.message}</div>}
    </div>
  );
}

// ── JSON / HTTP 响应体解析 ────────────────────────────────────────────
/**
 * 支持把整段 HTTP 响应的状态行与头剥掉，只对 body 做 JSON 格式化；
 * 可把任意字段路径的值存为全局变量，供发送框 \[var(#name)] 引用。
 */
export function JsonPanel({
  focus, latestRx, comm,
}: {
  focus: LogLine | null;
  latestRx: LogLine | null;
  comm: CommController;
}) {
  const { t } = useI18n();
  const [stripHttp, setStripHttp] = useState(true);
  const [waitComplete, setWaitComplete] = useState(true);
  const [varName, setVarName] = useState('');
  const [msg, setMsg] = useState('');

  const line = focus || latestRx;
  const bytes = useMemo(() => (line ? base64ToBytes(line.b64) : new Uint8Array(0)), [line]);
  const parsed = useMemo(() => parseJsonFromBytes(bytes, stripHttp), [bytes, stripHttp]);
  const blocked = waitComplete && stripHttp && parsed.http.isHttp && !parsed.http.complete;
  const paths = useMemo(
    () => (parsed.json.ok ? collectJsonPaths(parsed.json.value) : []),
    [parsed]
  );

  const warnText: Record<string, string> = {
    HEADERS_INCOMPLETE: t('HTTP 响应头尚未接收完整'),
    BODY_INCOMPLETE: t('HTTP body 尚未接收完整'),
    CHUNKED_UNSUPPORTED: t('暂不支持 Transfer-Encoding: chunked，请在设备侧改用 Content-Length'),
    ENCODING_UNSUPPORTED: t('暂不支持该 Content-Encoding（如 gzip），请在设备侧关闭压缩'),
  };

  const copyPath = (p: string) => {
    void navigator.clipboard?.writeText(p).catch(() => {});
    setMsg(t('已复制路径 {path}', { path: p }));
  };

  const storePath = (p: string) => {
    const name = varName.trim();
    if (checkVariableName(name, comm.variables)) {
      setMsg(t('变量名无效或已存在'));
      return;
    }
    const r = jsonPath(parsed.json.value, p);
    if (!r.found) { setMsg(t('路径不存在')); return; }
    const value = jsonValueToString(r.value).slice(0, MAX_VARIABLE_VALUE);
    comm.addVariable({ name, value, encoding: 'utf8', readonly: false, persist: true });
    setMsg(t('已存为变量 #{name}', { name }));
  };

  return (
    <div className="dv-panel">
      <div className="dv-row">
        <span className="dv-label">{t('JSON')}</span>
        <label className="cfg-inline">
          <input type="checkbox" checked={stripHttp} onChange={(e) => setStripHttp(e.target.checked)} />
          {t('剥离 HTTP 头，仅解析 body')}
        </label>
        <label className="cfg-inline">
          <input type="checkbox" checked={waitComplete} onChange={(e) => setWaitComplete(e.target.checked)} />
          {t('等待完整 body')}
        </label>
        <span className="dv-hint">
          {line ? t('数据源：选中的帧 / 最新接收帧') : t('暂无接收数据')}
        </span>
      </div>

      {parsed.http.isHttp && (
        <div className="dv-row">
          <span className="dv-hint">{parsed.http.statusLine}</span>
          <span className="dv-hint">Content-Length: {parsed.http.contentLength ?? '-'}</span>
          <span className="dv-hint">{parsed.http.complete ? t('body 已到齐') : t('body 未到齐')}</span>
          {parsed.json.extracted && <span className="dv-hint">{t('从混杂文本中截出 JSON 片段')}</span>}
        </div>
      )}
      {parsed.http.warning && <div className="dv-error">{warnText[parsed.http.warning]}</div>}

      {blocked ? (
        <div className="dv-hint">{t('等待剩余字节到齐后再解析，避免半包误判。')}</div>
      ) : parsed.json.ok ? (
        <pre className="json-view">{JSON.stringify(parsed.json.value, null, 2)}</pre>
      ) : (
        <div className="dv-error">{t('JSON 解析失败：{code}', { code: parsed.json.error || '' })}</div>
      )}

      {parsed.json.ok && !blocked && (
        <>
          <div className="dv-row">
            <input
              className="field short"
              value={varName}
              placeholder={t('变量名')}
              onChange={(e) => setVarName(e.target.value)}
            />
            <span className="dv-hint">{t('填写变量名后，点「存为变量」把该字段值写入全局变量表')}</span>
            <button className="btn sm" onClick={() => setVarName('')}>{t('清空')}</button>
          </div>
          <div className="json-paths">
            {paths.slice(0, 40).map((p) => {
              const v = jsonPath(parsed.json.value, p);
              return (
                <div key={p} className="json-path-row">
                  <code className="json-path-code">{p}</code>
                  <span className="json-path-val">{v.found ? jsonValueToString(v.value) : ''}</span>
                  <button className="btn sm" onClick={() => copyPath(p)}>{t('复制')}</button>
                  <button className="btn sm" disabled={!varName.trim()} onClick={() => storePath(p)}>{t('存为变量')}</button>
                </div>
              );
            })}
          </div>
        </>
      )}
      {msg && <div className="dv-msg">{msg}</div>}
    </div>
  );
}

/** 虚拟串口桥面板：DTE/DCE 双视角数据流 + 信号线状态 + 配置入口。 */
export function VspPanel({ comm, session, onOpenConfig }: {
  comm: CommController;
  session: Session;
  onOpenConfig: () => void;
}) {
  const { t } = useI18n();
  const [onlySession, setOnlySession] = useState(true);
  const events = useMemo(
    () => (onlySession ? comm.vspEvents.filter((e) => e.sessionId === session.id) : comm.vspEvents).slice(-200),
    [comm.vspEvents, onlySession, session.id],
  );
  const stats = useMemo(() => {
    let inBytes = 0, outBytes = 0, inFrames = 0, outFrames = 0;
    for (const e of events) {
      const n = base64ToBytes(e.b64).length;
      if (e.dir === 'in') { inBytes += n; inFrames += 1; }
      else { outBytes += n; outFrames += 1; }
    }
    return { inBytes, outBytes, inFrames, outFrames };
  }, [events]);
  const statuses = comm.vspStatus.filter((s) => !onlySession || s.sessionId === session.id);
  const bit = (v: boolean | null | undefined): string =>
    v === null || v === undefined ? '?' : (v ? '1' : '0');

  return (
    <div className="dv-panel vsp-panel">
      <div className="vsp-head">
        <div className="vsp-title">{t('虚拟串口桥 · 输入输出数据')}</div>
        <label className="cfg-inline">
          <input type="checkbox" checked={onlySession} onChange={(e) => setOnlySession(e.target.checked)} />
          {t('仅当前会话')}
        </label>
        <button className="btn sm" onClick={onOpenConfig}>{t('配置映射')}</button>
        <button className="btn sm" onClick={comm.clearVspEvents}>{t('清空')}</button>
        <div className="spacer" />
        <span className="hint" style={{ margin: 0 }}>
          {t('DTE→DCE {f1} 帧 / {b1} B · DCE→DTE {f2} 帧 / {b2} B', {
            f1: stats.inFrames, b1: stats.inBytes, f2: stats.outFrames, b2: stats.outBytes,
          })}
        </span>
      </div>

      {statuses.length > 0 && (
        <div className="vsp-status-row">
          {statuses.map((s) => (
            <span className="vsp-status-chip" key={s.ruleId}>
              {s.endpoint} · {t('{n} 个连接', { n: s.clients })} · {s.baudRate} bps
              <span className="vsp-bits-inline">
                {' '}CTS {bit(s.signals.cts)} DSR {bit(s.signals.dsr)} DCD {bit(s.signals.dcd)} RI {bit(s.signals.ri)}
                {' '}RTS {bit(s.signals.rts)} DTR {bit(s.signals.dtr)} BRK {bit(s.signals.brk)}
              </span>
            </span>
          ))}
        </div>
      )}

      <div className="vsp-stream">
        {events.length === 0 ? (
          <div className="hint">{t('暂无桥接数据。启动映射后，上位机与远端之间的字节会显示在这里。')}</div>
        ) : events.map((e, i) => {
          const bytes = base64ToBytes(e.b64);
          return (
            <div className={`vsp-line ${e.dir}`} key={`${e.ts}-${i}`}>
              <span className="vsp-ts">{formatTime(e.ts)}</span>
              <span className="vsp-dir">{e.dir === 'in' ? t('DTE→DCE 输入') : t('DCE→DTE 输出')}</span>
              <span className="mono vsp-hex">{bufferToHex(bytes)}</span>
              <span className="mono vsp-ascii">{bufferToAscii(bytes)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
