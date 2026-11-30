import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CommController } from '../hooks/useComm';
import { useDebugTools } from '../hooks/useDebugTools';
import type { LogLine, Session } from '../types';
import { bufferToAscii, bufferToDump, bufferToHex } from '../utils/conversions';
import { base64ToBytes, bytesToBase64 } from '../utils/base64';
import { formatTime } from '../utils/timestamp';
import { useI18n } from '../i18n';
import { EMPTY_FILTER, filterLogLines, matchRanges, splitByRanges, type FilterSpec } from '../utils/logFilter';
import { annotateFrames, formatDelta } from '../utils/framing';
import {
  ComparePanel, DissectPanel, FilePanel, FilterPanel, JsonPanel, ReplayPanel, StatsPanel, VspPanel,
} from './DataPanels';
import VirtualSerialDrawer from './VirtualSerialDrawer';

type ViewMode = 'ascii' | 'hex' | 'dump';
type PanelKind = 'filter' | 'compare' | 'stats' | 'dissect' | 'json' | 'replay' | 'file' | 'vsp' | null;

const DIR_LABEL: Record<LogLine['dir'], string> = { rx: 'RX', tx: 'TX', sys: '··' };
const RENDER_CAP = 6000;
const decoder = new TextDecoder();

export default function DataView({ session, comm }: { session: Session; comm: CommController }) {
  const { t } = useI18n();
  const [mode, setMode] = useState<ViewMode>('ascii');
  const [autoScroll, setAutoScroll] = useState(true);
  const [showTs, setShowTs] = useState(true);
  const [showDelta, setShowDelta] = useState(false);
  const [panel, setPanel] = useState<PanelKind>(null);
  const [vspDrawerOpen, setVspDrawerOpen] = useState(false);
  const [spec, setSpec] = useState<FilterSpec>(EMPTY_FILTER);
  const [compareA, setCompareA] = useState<LogLine | null>(null);
  const [compareB, setCompareB] = useState<LogLine | null>(null);
  const [focus, setFocus] = useState<LogLine | null>(null);
  const tools = useDebugTools(session, comm);
  const scrollRef = useRef<HTMLDivElement>(null);
  const atBottomRef = useRef(true);

  const bodyOf = useCallback(
    (l: LogLine): string => {
      const buf = base64ToBytes(l.b64);
      if (l.dir === 'sys') return decoder.decode(buf);
      return mode === 'ascii' ? bufferToAscii(buf) : mode === 'hex' ? bufferToHex(buf) : bufferToDump(buf);
    },
    [mode]
  );

  // 依赖 linesVersion 触发重渲染
  const lines = comm.getLines(session.id);
  const capped = useMemo(() => (lines.length > RENDER_CAP ? lines.slice(lines.length - RENDER_CAP) : lines), [
    lines,
    comm.linesVersion,
  ]);
  const shown = useMemo(() => filterLogLines(capped, spec, bodyOf), [capped, spec, bodyOf]);
  const cells = useMemo(
    () => (showDelta ? annotateFrames(shown, comm.frameGapMs) : []),
    [showDelta, shown, comm.frameGapMs]
  );
  const latestRx = useMemo(() => {
    for (let i = capped.length - 1; i >= 0; i--) if (capped[i].dir === 'rx') return capped[i];
    return null;
  }, [capped]);
  const hasQuery = !!spec.query.trim();

  // 比对 / 解析选中的是具体某一帧，切换会话后必须清空，避免显示上个会话的旧字节
  useEffect(() => {
    setCompareA(null);
    setCompareB(null);
    setFocus(null);
  }, [session.id]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (autoScroll && atBottomRef.current) el.scrollTop = el.scrollHeight;
  }, [shown, cells, autoScroll, comm.linesVersion]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  };

  const onLineClick = (l: LogLine) => {
    setFocus(l);
    if (panel !== 'compare') return;
    if (!compareA || (compareA && compareB)) {
      setCompareA(l);
      setCompareB(null);
    } else {
      setCompareB(l);
    }
  };

  const doSave = async () => {
    const all = comm.getLines(session.id);
    const text = all
      .map((l) => {
        const buf = base64ToBytes(l.b64);
        const ts = formatTime(l.ts, true);
        const peer = l.peer ? ` ${l.peer}` : '';
        return `[${ts}] ${DIR_LABEL[l.dir]}${peer}  HEX:${bufferToHex(buf)}  ASCII:${bufferToAscii(buf)}`;
      })
      .join('\n');
    const name = `commbridge_${session.name}_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.log`;
    const res = await window.api.saveLog(bytesToBase64(new TextEncoder().encode(text)), name);
    if (!res.ok) alert(t('保存失败：') + (res.message || t('未知错误')));
    else alert(t('已保存：\n') + res.path);
  };

  const toggle = (p: Exclude<PanelKind, null>) => setPanel((cur) => (cur === p ? null : p));

  const renderBody = (l: LogLine, body: string) => {
    if (!hasQuery) return body;
    const pieces = splitByRanges(body, matchRanges(body, spec));
    return pieces.map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>));
  };

  const renderLine = (l: LogLine, deltaMs: number | null, groupStart: boolean, group: number) => {
    const body = bodyOf(l);
    const picked = l === compareA || l === compareB;
    return (
      <div
        key={l.key}
        className={`log-line ${l.dir}${picked ? ' picked' : ''}${focus === l ? ' focused' : ''}`}
        onClick={() => onLineClick(l)}
      >
        {showTs && <span className="ts">{formatTime(l.ts)}</span>}
        {showDelta && <span className="dt">{formatDelta(deltaMs)}</span>}
        <span className="badge">{DIR_LABEL[l.dir]}</span>
        {l.peer && <span className="peer">{l.peer}</span>}
        <span className={`body ${mode === 'hex' || mode === 'dump' ? 'hex' : ''}`}>
          {renderBody(l, body)}
        </span>
        {showDelta && groupStart && <span className="frame-tag">{t('帧 {n}', { n: group + 1 })}</span>}
      </div>
    );
  };

  return (
    <div className="data-wrap">
      <div className="data-toolbar">
        <div className="toggle">
          {(['ascii', 'hex', 'dump'] as ViewMode[]).map((m) => (
            <button key={m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)}>
              {m === 'ascii' ? 'ASCII' : m === 'hex' ? 'HEX' : t('混合')}
            </button>
          ))}
        </div>
        <button className={`btn sm ${autoScroll ? 'primary' : ''}`} onClick={() => setAutoScroll((v) => !v)}>
          {t('自动滚动')} {autoScroll ? t('开') : t('关')}
        </button>
        <button className={`btn sm ${showTs ? 'primary' : ''}`} onClick={() => setShowTs((v) => !v)}>
          {t('时间戳')} {showTs ? t('开') : t('关')}
        </button>
        <span className="dv-sep" />
        <button className={`btn sm ${panel === 'filter' ? 'primary' : ''}`} onClick={() => toggle('filter')}>
          ⌕ {t('搜索')}
        </button>
        <button className={`btn sm ${showDelta ? 'primary' : ''}`} onClick={() => setShowDelta((v) => !v)}>
          Δt
        </button>
        {showDelta && (
          <>
            <span className="dv-hint">{t('分组间隔')}</span>
            <input
              className="field tiny"
              type="number"
              min={0}
              max={60000}
              value={comm.frameGapMs}
              onChange={(e) => comm.setFrameGapMs(Math.max(0, Number(e.target.value) || 0))}
            />
            <span className="dv-hint">ms</span>
          </>
        )}
        <button className={`btn sm ${panel === 'compare' ? 'primary' : ''}`} onClick={() => toggle('compare')}>
          ⇋ {t('比对')}
        </button>
        <button className={`btn sm ${panel === 'stats' ? 'primary' : ''}`} onClick={() => toggle('stats')}>
          📈 {t('统计')}
        </button>
        <button className={`btn sm ${panel === 'dissect' ? 'primary' : ''}`} onClick={() => toggle('dissect')}>
          ⚙ {t('解析')}
        </button>
        <button className={`btn sm ${panel === 'json' ? 'primary' : ''}`} onClick={() => toggle('json')}>
          {'{ }'} {t('JSON')}
        </button>
        <button className={`btn sm ${panel === 'replay' ? 'primary' : ''}`} onClick={() => toggle('replay')}>
          ⏺ {t('录制')}
        </button>
        <button className={`btn sm ${panel === 'file' ? 'primary' : ''}`} onClick={() => toggle('file')}>
          📄 {t('文件')}
        </button>
        <button className={`btn sm ${panel === 'vsp' ? 'primary' : ''}`} onClick={() => toggle('vsp')}>
          ⇄ {t('VSP')}
        </button>
        <div className="spacer" />
        <span className="stat">
          {t('行数')} <b>{lines.length}</b> · RX <b>{comm.getBytes(session.id).rx}</b> · TX <b>{comm.getBytes(session.id).tx}</b> B
        </span>
        <button className="btn sm" onClick={() => comm.clearData(session.id)}>{t('清空')}</button>
        <button className="btn sm" onClick={doSave}>{t('保存日志')}</button>
      </div>

      {panel === 'filter' && <FilterPanel spec={spec} setSpec={setSpec} matched={shown.length} total={capped.length} />}
      {panel === 'compare' && (
        <ComparePanel
          a={compareA}
          b={compareB}
          onSwap={() => { setCompareA(compareB); setCompareB(compareA); }}
          onClear={() => { setCompareA(null); setCompareB(null); }}
        />
      )}
      {panel === 'stats' && <StatsPanel lines={capped} />}
      {panel === 'dissect' && <DissectPanel focus={focus} comm={comm} />}
      {panel === 'json' && <JsonPanel focus={focus} latestRx={latestRx} comm={comm} />}
      {panel === 'replay' && <ReplayPanel tools={tools} />}
      {panel === 'file' && <FilePanel tools={tools} />}
      {panel === 'vsp' && (
        <VspPanel comm={comm} session={session} onOpenConfig={() => setVspDrawerOpen(true)} />
      )}

      <div className="data-scroll" ref={scrollRef} onScroll={onScroll}>
        {shown.length === 0 && (
          <div style={{ color: 'var(--text-faint)' }}>
            {hasQuery ? t('没有匹配的报文') : t('等待数据…（接收到的报文将显示在此处）')}
          </div>
        )}
        {showDelta
          ? cells.map((c) => renderLine(c.line, c.deltaMs, c.groupStart, c.group))
          : shown.map((l) => renderLine(l, null, false, 0))}
      </div>
      {vspDrawerOpen && (
        <VirtualSerialDrawer comm={comm} onClose={() => setVspDrawerOpen(false)} />
      )}
    </div>
  );
}
