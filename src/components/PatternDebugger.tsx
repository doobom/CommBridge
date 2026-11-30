import { useMemo, useState } from 'react';
import type { PatternMode } from '../utils/pattern';
import { buildReply, compileMatchPattern, matchPattern } from '../utils/pattern';
import { base64ToBytes } from '../utils/base64';
import { bufferToHex } from '../utils/conversions';
import type { LogLine } from '../types';
import { useI18n, tr } from '../i18n';

/** 把十六进制文本解析为字节数组；支持空格/逗号分隔或连续写法。 */
function parseHexFrame(text: string): Uint8Array | null {
  const clean = text.replace(/[,\s]/g, '');
  if (!clean || clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) return null;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/**
 * 帧样例学习 + 在线调试器：
 * - 学习：输入一帧真实报文，勾选哪些字节是变量，自动生成 \[N:#var] 接收模式。
 * - 调试：输入接收模式 / 回复模式，即时查看匹配结果、捕获变量与生成的回复帧。
 */
export default function PatternDebugger({
  initialMatch,
  initialReply,
  historyLines,
  onUsePattern,
}: {
  initialMatch: string;
  initialReply: string;
  historyLines: LogLine[];
  onUsePattern: (match: string, reply: string) => void;
}) {
  const { t } = useI18n();
  const [frameText, setFrameText] = useState('');
  const [matchText, setMatchText] = useState(initialMatch);
  const [replyText, setReplyText] = useState(initialReply);
  const [variableFlags, setVariableFlags] = useState<boolean[]>([]);
  const [showHistory, setShowHistory] = useState(false);

  const frame = useMemo(() => parseHexFrame(frameText), [frameText]);

  const toggleVar = (i: number) => {
    setVariableFlags((prev) => {
      const next = [...prev];
      next[i] = !next[i];
      return next;
    });
  };

  const applyFrame = (hex: string) => {
    setFrameText(hex);
    const bytes = parseHexFrame(hex);
    setVariableFlags(bytes ? Array(bytes.length).fill(false) : []);
  };

  /** 依据勾选的可变字节生成接收模式：连续变量字节合并为一个 \[N:#vN]，固定字节写为 \xHH。 */
  const learnPattern = () => {
    if (!frame) return;
    const flags = variableFlags.length === frame.length ? variableFlags : Array(frame.length).fill(false);
    let out = '';
    let i = 0;
    let varIdx = 0;
    while (i < frame.length) {
      if (flags[i]) {
        let j = i;
        while (j < frame.length && flags[j]) j++;
        const width = j - i;
        out += `\\[${width}:#v${varIdx++}]`;
        i = j;
      } else {
        let j = i;
        while (j < frame.length && !flags[j]) j++;
        for (let k = i; k < j; k++) out += `\\x${frame[k].toString(16).padStart(2, '0')}`;
        i = j;
      }
    }
    setMatchText(out);
  };

  const testResult = useMemo(() => {
    if (!frame) return null;
    try {
      const tokens = compileMatchPattern(matchText, 'ascii' as PatternMode);
      const m = matchPattern(tokens, frame);
      let replyHex = '';
      let replyErr = '';
      if (m.matched) {
        try {
          replyHex = bufferToHex(buildReply(replyText, 'ascii' as PatternMode, m.vars), 1);
        } catch (e: any) {
          replyErr = t('回复构造失败：{msg}', { msg: e?.message || e });
        }
      }
      return { matched: m.matched, reason: m.reason, vars: m.vars, replyHex, replyErr };
    } catch (e: any) {
      return { matched: false, reason: t('模式语法错误：{msg}', { msg: e?.message || e }), vars: {}, replyHex: '', replyErr: '' };
    }
  }, [frame, matchText, replyText]);

  const historyFrames = historyLines
    .filter((l) => l.dir === 'rx' && l.b64)
    .slice(-12)
    .reverse();

  return (
    <div className="dbg-panel">
      <div className="dbg-section">
        <label>{t('① 输入帧样例（HEX）')}</label>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input
            className="pattern-input"
            value={frameText}
            placeholder={t('例如：01 06 00 01 00 02 58 3B')}
            onChange={(e) => applyFrame(e.target.value)}
          />
          {historyLines.length > 0 && (
            <button className="btn sm" onClick={() => setShowHistory((v) => !v)}>{t('历史')}</button>
          )}
        </div>
        {showHistory && (
          <div className="dbg-history">
            {historyFrames.length === 0 && <div className="hint">{t('暂无 RX 历史')}</div>}
            {historyFrames.map((l) => {
              const hex = bufferToHex(base64ToBytes(l.b64), 1);
              return (
                <div key={l.key} className="dbg-history-item" onClick={() => { applyFrame(hex); setShowHistory(false); }}>
                  {hex}
                </div>
              );
            })}
          </div>
        )}
        {frame && (
          <div className="dbg-bytes">
            {Array.from(frame).map((b, i) => (
              <button
                key={i}
                className={`dbg-byte ${variableFlags[i] ? 'var' : ''}`}
                title={t('字节 {i}：点击切换为变量', { i })}
                onClick={() => toggleVar(i)}
              >
                {b.toString(16).padStart(2, '0')}
              </button>
            ))}
            <span className="hint" style={{ marginLeft: 6 }}>{t('点击字节切换为变量（高亮），连续变量自动合并')}</span>
          </div>
        )}
        <button className="btn sm" style={{ marginTop: 6 }} onClick={learnPattern} disabled={!frame}>
          {t('从样例生成接收模式 →')}
        </button>
      </div>

      <div className="dbg-section">
        <label>{t('② 接收模式 / 回复模式')}</label>
        <textarea className="pattern-input" rows={2} value={matchText} placeholder={t('接收模式')} onChange={(e) => setMatchText(e.target.value)} />
        <textarea className="pattern-input" rows={2} value={replyText} placeholder={t('回复模式')} onChange={(e) => setReplyText(e.target.value)} />
        <button
          className="btn sm"
          style={{ marginTop: 6 }}
          onClick={() => onUsePattern(matchText, replyText)}
          disabled={!matchText.trim() || !replyText.trim()}
        >
          {t('应用模式到编辑器')}
        </button>
      </div>

      {frame && testResult && (
        <div className="dbg-section">
          <label>{t('③ 即时结果')}</label>
          <div className={`dbg-result ${testResult.matched ? 'ok' : 'bad'}`}>
            {t('匹配：')}{testResult.matched ? t('成功') : t('失败') + (testResult.reason ? ' · ' + testResult.reason : '')}
          </div>
          {Object.entries(testResult.vars).length > 0 && (
            <div className="dbg-vars">
              {Object.entries(testResult.vars).map(([k, v]) => (
                <span key={k} className="tag-mini">#{k} = {bufferToHex(v, 1)}</span>
              ))}
            </div>
          )}
          {testResult.replyHex && <div className="dbg-result ok">{t('回复：')}{testResult.replyHex}</div>}
          {testResult.replyErr && <div className="dbg-result bad">{testResult.replyErr}</div>}
        </div>
      )}
    </div>
  );
}
