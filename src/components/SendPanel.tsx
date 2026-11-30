import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CommController } from '../hooks/useComm';
import type { QuickCommand, Session, Variable } from '../types';
import { parseSendInput, bufferToHex } from '../utils/conversions';
import { CHECKSUM_ALGOS } from '../utils/checksum';
import { bytesToBase64 } from '../utils/base64';
import { encodeVariable } from '../utils/variables';
import { useI18n, tr } from '../i18n';

/** 构造反斜杠字面量，避免在拼接 \[var(#name)] 时堆叠转义符 */
const BSL = String.fromCharCode(92);

function concatBytes(...arrs: Uint8Array[]): Uint8Array {
  const total = arrs.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arrs) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

// 动态校验字段示例：前面为 6 字节报文，\[2:re(calc(0,-1,CRC16_MODBUS))]
// 表示对“前面全部字节”计算 CRC16_MODBUS，输出 2 字节并翻转字节序。
const CHECKSUM_EXAMPLE = '\\x01\\x06\\x01\\x01\\x00\\x01\\[2:re(calc(0,-1,CRC16_MODBUS))]';

export default function SendPanel({
  session,
  comm,
}: {
  session: Session;
  comm: CommController;
}) {
  const { t } = useI18n();
  const [text, setText] = useState('');
  const [mode, setMode] = useState<'ascii' | 'hex'>('ascii');
  const [appendCRLF, setAppendCRLF] = useState(false);
  const [clearAfter, setClearAfter] = useState(false);
  const [timedOn, setTimedOn] = useState(false);
  const [intervalMs, setIntervalMs] = useState(1000);
  const [showHist, setShowHist] = useState(false);
  const [showQuick, setShowQuick] = useState(false);
  const [showCs, setShowCs] = useState(false);
  const [showVars, setShowVars] = useState(false);
  const [newName, setNewName] = useState('');
  // 动态校验插入设置
  const [csAlgo, setCsAlgo] = useState<string>('crc16-modbus');
  const [csWidth, setCsWidth] = useState(2);
  const [csStart, setCsStart] = useState(0);
  const [csEndLast, setCsEndLast] = useState(true);
  const [csEnd, setCsEnd] = useState(-1);
  const [csRe, setCsRe] = useState(true);
  // 快捷指令编辑（别名 + 内容）
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [editText, setEditText] = useState('');
  const [editMode, setEditMode] = useState<'ascii' | 'hex'>('ascii');

  // 弹层定位 refs（用于把弹窗夹在视口内，永不溢出界面）
  const histBtnRef = useRef<HTMLButtonElement>(null);
  const histPopRef = useRef<HTMLDivElement>(null);
  const quickBtnRef = useRef<HTMLButtonElement>(null);
  const quickPopRef = useRef<HTMLDivElement>(null);
  const csBtnRef = useRef<HTMLButtonElement>(null);
  const csPopRef = useRef<HTMLDivElement>(null);
  const varBtnRef = useRef<HTMLButtonElement>(null);
  const varPopRef = useRef<HTMLDivElement>(null);

  const textRef = useRef(text);
  const modeRef = useRef(mode);
  const crlfRef = useRef(appendCRLF);
  textRef.current = text;
  modeRef.current = mode;
  crlfRef.current = appendCRLF;

  const connected = session.status === 'open';
  const disabled = !connected;

  const quick = comm.quick;
  const history = comm.history;

  const buildBuffer = (raw: string, m: 'ascii' | 'hex', crlf: boolean): Uint8Array | null => {
    let buf: Uint8Array;
    try {
      // 第三参数传入全局变量表：\[var(#name)] 按变量编码插入字节
      buf = parseSendInput(raw, m, comm.variableBytes());
    } catch (e: any) {
      alert(t('解析失败：') + e.message);
      return null;
    }
    if (crlf) buf = concatBytes(buf, new Uint8Array([0x0d, 0x0a]));
    // 套用当前启用的帧封装方案（帧头 / 帧尾附加位：校验、固定字节、长度、流水号、时间戳）
    buf = comm.applyEnvelope(buf, 'manual');
    return buf;
  };

  const doSend = async (raw?: string, m?: 'ascii' | 'hex', crlf?: boolean) => {
    const rawText = raw ?? textRef.current;
    const mm = m ?? modeRef.current;
    const cl = crlf ?? crlfRef.current;
    if (!rawText && !cl) return; // 空内容且不附加换行
    const buf = buildBuffer(rawText, mm, cl);
    if (!buf) return;
    if (buf.length === 0 && !cl) return;
    const res = await comm.sendData(session.id, bytesToBase64(buf));
    if (res.ok) {
      if (raw === undefined) {
        // 来自输入框：记录历史（去重 + 截断，统一持久化到配置文件）
        comm.addHistory(rawText);
        if (clearAfter) setText('');
      }
    }
  };

  // 定时发送
  useEffect(() => {
    if (!timedOn || !connected) return;
    const id = setInterval(() => {
      doSend();
    }, Math.max(50, intervalMs));
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timedOn, connected, intervalMs]);

  // 将弹层定位在触发按钮附近，并夹取在视口内（空间不足时自动翻转方向）
  const placePopover = (btn: HTMLElement, pop: HTMLElement) => {
    const r = btn.getBoundingClientRect();
    const m = 8;
    const ph = pop.offsetHeight;
    const pw = pop.offsetWidth;
    let top: number;
    if (r.top >= ph + m) top = r.top - ph - m; // 优先向上
    else if (window.innerHeight - r.bottom >= ph + m) top = r.bottom + m; // 向下
    else top = Math.max(m, window.innerHeight - ph - m);
    let left = r.left;
    if (left + pw > window.innerWidth - m) left = window.innerWidth - pw - m;
    if (left < m) left = m;
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  };

  useLayoutEffect(() => {
    if (showHist && histBtnRef.current && histPopRef.current)
      placePopover(histBtnRef.current, histPopRef.current);
  }, [showHist]);

  useLayoutEffect(() => {
    if (showQuick && quickBtnRef.current && quickPopRef.current)
      placePopover(quickBtnRef.current, quickPopRef.current);
  }, [showQuick]);

  useLayoutEffect(() => {
    if (showCs && csBtnRef.current && csPopRef.current)
      placePopover(csBtnRef.current, csPopRef.current);
  }, [showCs]);

  useLayoutEffect(() => {
    if (showVars && varBtnRef.current && varPopRef.current)
      placePopover(varBtnRef.current, varPopRef.current);
  }, [showVars, comm.variables]);

  // 点击弹层外部关闭；窗口尺寸变化时重新夹取位置
  useEffect(() => {
    if (!showHist && !showQuick && !showCs && !showVars) return;
    const onDown = (e: MouseEvent) => {
      const el = e.target as HTMLElement;
      if (!el.closest('.send-rel')) {
        setShowHist(false);
        setShowQuick(false);
        setShowCs(false);
        setShowVars(false);
      }
    };
    const onResize = () => {
      if (showHist && histBtnRef.current && histPopRef.current)
        placePopover(histBtnRef.current, histPopRef.current);
      if (showQuick && quickBtnRef.current && quickPopRef.current)
        placePopover(quickBtnRef.current, quickPopRef.current);
      if (showCs && csBtnRef.current && csPopRef.current)
        placePopover(csBtnRef.current, csPopRef.current);
      if (showVars && varBtnRef.current && varPopRef.current)
        placePopover(varBtnRef.current, varPopRef.current);
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('resize', onResize);
    };
  }, [showHist, showQuick, showCs, showVars]);

  /** 把变量引用追加到发送框（不覆盖已有内容） */
  const insertVarRef = (name: string) => {
    setText((prev) => `${prev}${BSL}[var(#${name})]`);
    setShowVars(false);
  };

  /** 变量值预览：按编码序列化成 HEX，非法值明确标出 */
  const previewVar = (v: Variable): string => {
    try {
      const hex = bufferToHex(encodeVariable(v));
      return hex.length > 48 ? `${hex.slice(0, 48)}…` : hex || t('(空)');
    } catch {
      return t('值无法编码');
    }
  };

  const saveNewQuick = () => {
    const rawText = textRef.current.trim();
    if (!rawText) return;
    const name = newName.trim() || rawText.slice(0, 12);
    comm.addQuick({ name, text: rawText, mode: modeRef.current });
    setNewName('');
  };

  const delQuick = (i: number) => comm.removeQuick(i);

  const delHist = (i: number) => comm.removeHistory(i);

  // 快捷指令编辑：别名 + 内容 + 模式
  const startEdit = (i: number) => {
    const q = quick[i];
    setEditingIndex(i);
    setEditName(q.name);
    setEditText(q.text);
    setEditMode(q.mode);
  };
  const saveEdit = () => {
    if (editingIndex === null) return;
    const name = editName.trim() || editText.trim().slice(0, 12);
    comm.updateQuick(editingIndex, { name, text: editText, mode: editMode });
    setEditingIndex(null);
  };
  const cancelEdit = () => setEditingIndex(null);

  const insertExample = () => {
    setText((prev) => (prev && prev.length ? prev + '\n' : '') + CHECKSUM_EXAMPLE);
  };

  // 根据设置生成动态校验字段片段（预览与插入共用）
  const buildCsSnippet = (): string => {
    const width = Math.max(1, Math.min(8, Math.floor(csWidth) || 1));
    const end = csEndLast ? -1 : Math.floor(csEnd);
    return `\\[${width}:${csRe ? 're' : ''}(calc(${csStart},${end},${csAlgo}))]`;
  };

  // 按设置生成动态校验字段并追加到发送框末尾
  const insertChecksumField = () => {
    setText((prev) => (prev && prev.length ? prev + buildCsSnippet() : buildCsSnippet()));
    setShowCs(false);
  };

  const csPreview = buildCsSnippet();

  return (
    <div className="send-panel">
      <div className="send-row">
        <textarea
          className="send-input"
          placeholder={mode === 'hex' ? t('十六进制，如：01 0A FF  或 \\x01\\x0A；动态校验 \\[N:re(calc(start,end,ALGO))]') : t('文本内容，支持 \\r \\n \\t \\xHH 转义；动态校验 \\[N:re(calc(start,end,ALGO))]')}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') doSend();
          }}
        />
        <div className="send-actions">
          <button className="btn primary" disabled={disabled} onClick={() => doSend()}>
            {t('发送 (Ctrl+↵)')}
          </button>
          <div className="toggle">
            <button className={mode === 'ascii' ? 'on' : ''} onClick={() => setMode('ascii')}>
              ASCII
            </button>
            <button className={mode === 'hex' ? 'on' : ''} onClick={() => setMode('hex')}>
              HEX
            </button>
          </div>
        </div>
      </div>

      <div className="send-hint">
        {t('动态校验：')}<code>\[N:re(calc(start,end,ALGO))]</code>{t(' —— N=输出字节数，')}<code>re</code>{t('=翻转字节序，')}<code>end=-1</code>{t('=到校验位前一位；支持算术，如 ')}<code>(calc(0,-1,xor)+0xFE)</code>{t('。点右侧「动态校验」可逐项设置后插入。')}
      </div>
      {/* 帧封装入口统一收敛到顶栏「⊞ 帧封装」按钮；此处只保留失败原因提示，不再放重复按钮 */}
      {comm.envelopeError && (
        <div className="env-status">
          <span className="env-err">{comm.envelopeError}</span>
        </div>
      )}

      <div className="send-tools">
        <div className="grp">
          <label>
            <input type="checkbox" checked={appendCRLF} onChange={(e) => setAppendCRLF(e.target.checked)} /> {t('附加 \\r\\n')}
          </label>
        </div>
        <div className="grp">
          <label>
            <input type="checkbox" checked={clearAfter} onChange={(e) => setClearAfter(e.target.checked)} /> {t('发送后清空')}
          </label>
        </div>
        <div className="grp">
          <label>
            <input type="checkbox" checked={timedOn} onChange={(e) => setTimedOn(e.target.checked)} /> {t('定时发送')}
          </label>
          <input
            className="field short"
            type="number"
            disabled={!timedOn}
            value={intervalMs}
            onChange={(e) => setIntervalMs(Number(e.target.value))}
          />
          <span style={{ fontSize: 11, color: 'var(--text-faint)' }}>ms</span>
        </div>

        <div className="send-rel">
          <button ref={histBtnRef} className="chip" onClick={() => { setShowHist((v) => !v); setShowQuick(false); setShowCs(false); setShowVars(false); }}>
            {t('历史 ({n})', { n: history.length })}
          </button>
          {showHist && (
            <div ref={histPopRef} className="history-pop">
              {history.length === 0 && <div className="pop-item">{t('暂无历史')}</div>}
              {history.map((h, i) => (
                <div
                  key={i}
                  className="pop-item"
                  onClick={() => {
                    setText(h);
                    setShowHist(false);
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 200 }}>
                    {h || t('(空行)')}
                  </span>
                  <span
                    className="del2"
                    onClick={(e) => {
                      e.stopPropagation();
                      delHist(i);
                    }}
                  >
                    ×
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="send-rel">
          <button ref={quickBtnRef} className="chip" onClick={() => { setShowQuick((v) => !v); setShowHist(false); setShowCs(false); setShowVars(false); }}>
            {t('快捷指令 ({n})', { n: quick.length })}
          </button>
          {showQuick && (
            <div ref={quickPopRef} className="qc-pop">
              <div className="qc-add">
                <input
                  className="qc-name"
                  placeholder={t('指令别名（可选）')}
                  value={newName}
                  autoFocus
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') saveNewQuick();
                  }}
                />
                <button className="btn sm primary" onClick={saveNewQuick}>
                  {t('保存当前输入')}
                </button>
              </div>
              <div className="pop-sep" />
              {quick.length === 0 && <div className="pop-item">{t('暂无快捷指令')}</div>}
              {quick.map((q, i) =>
                editingIndex === i ? (
                  <div key={i} className="pop-item" style={{ flexDirection: 'column', gap: 6 }}>
                    <input
                      className="qc-name"
                      placeholder={t('别名')}
                      value={editName}
                      autoFocus
                      onChange={(e) => setEditName(e.target.value)}
                    />
                    <textarea
                      className="qc-text"
                      placeholder={t('指令内容')}
                      value={editText}
                      rows={3}
                      onChange={(e) => setEditText(e.target.value)}
                    />
                    <div className="qc-mode">
                      <button className={editMode === 'ascii' ? 'on' : ''} onClick={() => setEditMode('ascii')}>ASCII</button>
                      <button className={editMode === 'hex' ? 'on' : ''} onClick={() => setEditMode('hex')}>HEX</button>
                    </div>
                    <div className="qc-edit-actions">
                      <button className="btn sm" onClick={cancelEdit}>{t('取消')}</button>
                      <button className="btn sm primary" onClick={saveEdit}>{t('保存')}</button>
                    </div>
                  </div>
                ) : (
                  <div key={i} className="pop-item" style={{ flexDirection: 'column', gap: 4 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
                      <b style={{ color: 'var(--text)' }}>{q.name}</b>
                      <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <span
                          className="del2"
                          title={t('编辑别名 / 内容')}
                          onClick={(e) => {
                            e.stopPropagation();
                            startEdit(i);
                          }}
                        >
                          ✎
                        </span>
                        <span
                          className="del2"
                          title={t('删除')}
                          onClick={(e) => {
                            e.stopPropagation();
                            delQuick(i);
                          }}
                        >
                          ×
                        </span>
                      </span>
                    </div>
                    <div style={{ fontFamily: 'var(--mono)', fontSize: 11, color: 'var(--text-dim)', wordBreak: 'break-all' }}>
                      {q.text || t('(空)')}
                    </div>
                    <div style={{ display: 'flex', gap: 6, width: '100%' }}>
                      <button
                        className="btn sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          doSend(q.text, q.mode, false);
                        }}
                      >
                        {t('发送')}
                      </button>
                      <button
                        className="btn sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          setText(q.text);
                          setMode(q.mode);
                          setShowQuick(false);
                        }}
                      >
                        {t('填入')}
                      </button>
                    </div>
                  </div>
                )
              )}
            </div>
          )}
        </div>

        <div className="send-rel">
          <button
            ref={varBtnRef}
            className="chip"
            onClick={() => { setShowVars((v) => !v); setShowHist(false); setShowQuick(false); setShowCs(false); }}
            title={t('插入全局变量引用到发送框')}
          >
            {t('变量 ({n})', { n: comm.variables.length })}
          </button>
          {showVars && (
            <div ref={varPopRef} className="qc-pop var-pop">
              <div className="var-pop-head">{t('点击变量，把引用追加到发送框')}</div>
              {comm.variables.length === 0 && (
                <div className="pop-item peer-empty">{t('暂无变量，可在「设置 → 变量」新增')}</div>
              )}
              {comm.variables.map((v) => (
                <div key={v.id} className="pop-item var-item" onClick={() => insertVarRef(v.name)}>
                  <span className="var-name">#{v.name}</span>
                  <span className="var-val">{previewVar(v)}</span>
                  <span className="tag-mini">{v.encoding}</span>
                </div>
              ))}
              <div className="pop-item var-item" onClick={() => insertVarRef('sys_ts')}>
                <span className="var-name">#sys_ts</span>
                <span className="var-val">{t('内置：当前时间戳（毫秒）')}</span>
                <span className="tag-mini">utf8</span>
              </div>
            </div>
          )}
        </div>

        <div className="send-rel">
          <button ref={csBtnRef} className="chip" onClick={() => { setShowCs((v) => !v); setShowHist(false); setShowQuick(false); setShowVars(false); }}>
            {t('动态校验')}
          </button>
          {showCs && (
            <div ref={csPopRef} className="cs-pop">
              <div className="cs-title">{t('插入动态校验字段')}</div>
              <div className="cs-row">
                <label>{t('校验算法')}</label>
                <select
                  className="field mid"
                  value={csAlgo}
                  onChange={(e) => setCsAlgo(e.target.value)}
                >
                  {CHECKSUM_ALGOS.map((a) => (
                    <option key={a.value} value={a.value}>
                      {t(a.label)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="cs-row">
                <label>{t('输出字节数')}</label>
                <input
                  className="field short"
                  type="number"
                  min={1}
                  max={8}
                  value={csWidth}
                  onChange={(e) => setCsWidth(Number(e.target.value))}
                />
                <span style={{ fontSize: 11, color: 'var(--text-faint)' }}>1~8</span>
              </div>
              <div className="cs-row">
                <label>{t('起始字节')}</label>
                <input
                  className="field short"
                  type="number"
                  value={csStart}
                  onChange={(e) => setCsStart(Number(e.target.value))}
                />
              </div>
              <div className="cs-row">
                <label>{t('结束字节')}</label>
                {csEndLast ? (
                  <label className="cs-inline">
                    <input type="checkbox" checked={csEndLast} onChange={(e) => setCsEndLast(e.target.checked)} /> {t('到末尾(-1)')}
                  </label>
                ) : (
                  <>
                    <input
                      className="field short"
                      type="number"
                      value={csEnd}
                      onChange={(e) => setCsEnd(Number(e.target.value))}
                    />
                    <label className="cs-inline">
                      <input type="checkbox" checked={csEndLast} onChange={(e) => setCsEndLast(e.target.checked)} /> {t('到末尾')}
                    </label>
                  </>
                )}
              </div>
              <div className="cs-row">
                <label className="cs-inline">
                  <input type="checkbox" checked={csRe} onChange={(e) => setCsRe(e.target.checked)} /> {t('小端输出（翻转字节序）')}
                </label>
              </div>
              <div className="cs-preview">
                {t('将插入：')}<code>{csPreview}</code>
              </div>
              <div className="cs-actions">
                <button className="btn sm" onClick={() => setShowCs(false)}>{t('取消')}</button>
                <button className="btn sm primary" onClick={insertChecksumField}>{t('插入到发送框')}</button>
              </div>
            </div>
          )}
        </div>

        <button className="chip" onClick={insertExample} title={t('插入动态校验字段示例')}>
          {t('插入校验示例')}
        </button>

        <div style={{ flex: 1 }} />
        {disabled && <span style={{ fontSize: 11, color: 'var(--text-faint)' }}>{t('请先打开/连接会话')}</span>}
      </div>
    </div>
  );
}
