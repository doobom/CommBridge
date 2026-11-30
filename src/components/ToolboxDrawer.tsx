import { useMemo, useState } from 'react';
import { CHECKSUM_ALGOS, checksumToHex, computeChecksum } from '../utils/checksum';
import { parseSendInput } from '../utils/conversions';
import {
  base64TextToBytes, base64ToUtf8, bytesToBase64Text, bytesToHexText,
  hexTextToBytes,
} from '../utils/base64Text';
import { parseJsonFromBytes } from '../utils/httpJson';
import { useI18n } from '../i18n';

type Tab = 'checksum' | 'base64' | 'json';

/**
 * 「∑ 工具箱」抽屉：把原本单功能的校验工具升级为多 tab 工具区。
 * 顶栏按钮数量与顺序保持不变，后续新增小工具只需再加一个 tab。
 */
export default function ToolboxDrawer({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>('checksum');
  return (
    <div className="drawer-mask" onClick={onClose}>
      <div className="drawer wide" onClick={(e) => e.stopPropagation()}>
        <button className="icon-btn close" onClick={onClose} title={t('关闭')}>×</button>
        <h3>{t('工具箱')}</h3>
        <div className="toolbox-tabs">
          <button className={tab === 'checksum' ? 'on' : ''} onClick={() => setTab('checksum')}>{t('校验计算')}</button>
          <button className={tab === 'base64' ? 'on' : ''} onClick={() => setTab('base64')}>{t('Base64 编解码')}</button>
          <button className={tab === 'json' ? 'on' : ''} onClick={() => setTab('json')}>{t('JSON 格式化')}</button>
        </div>
        {tab === 'checksum' && <ChecksumTab />}
        {tab === 'base64' && <Base64Tab />}
        {tab === 'json' && <JsonFormatTab />}
      </div>
    </div>
  );
}

function ChecksumTab() {
  const { t } = useI18n();
  const [input, setInput] = useState('');
  const [algo, setAlgo] = useState<(typeof CHECKSUM_ALGOS)[number]['value']>('crc16-modbus');
  const { hexVal, errMsg } = useMemo(() => {
    const raw = input.trim();
    if (!raw) return { hexVal: null as string | null, errMsg: null as string | null };
    try {
      const buf = parseSendInput(raw, 'hex');
      if (buf.length === 0) return { hexVal: null, errMsg: null };
      return { hexVal: checksumToHex(computeChecksum(algo, buf), algo), errMsg: null };
    } catch (e: any) {
      return { hexVal: null, errMsg: e.message };
    }
  }, [input, algo]);

  return (
    <div>
      <div className="row">
        <label>{t('输入数据（十六进制，支持 \\xHH 与空格分隔）')}</label>
        <textarea value={input} onChange={(e) => setInput(e.target.value)} placeholder={t('例如：01 03 00 00 00 01')} />
        <div className="hint">{t('将以十六进制解析后计算校验值。')}</div>
      </div>
      <div className="row">
        <label>{t('算法')}</label>
        <select value={algo} onChange={(e) => setAlgo(e.target.value as any)}>
          {CHECKSUM_ALGOS.map((a) => <option key={a.value} value={a.value}>{t(a.label)}</option>)}
        </select>
      </div>
      <div className="row">
        <label>{t('结果')}</label>
        <div className="result">
          <div className="algo">{t(CHECKSUM_ALGOS.find((a) => a.value === algo)?.label ?? '')}</div>
          {hexVal == null && errMsg == null ? (
            <div className="val" style={{ color: 'var(--text-faint)' }}>—</div>
          ) : errMsg != null ? (
            <div className="val" style={{ color: 'var(--err)', fontSize: 14 }}>{errMsg}</div>
          ) : (
            <div className="val">0x{hexVal}</div>
          )}
        </div>
      </div>
    </div>
  );
}

function Base64Tab() {
  const { t } = useI18n();
  // 错误信息必须用静态中文 key 调用 t()：check-i18n 只提取字面量，
  // 动态参数在英文模式下会原样漏出中文。
  const ERR_TEXT: Record<string, string> = {
    INVALID_BASE64: t('Base64 含非法字符'),
    INVALID_LENGTH: t('Base64 长度不是 4 的倍数（可关闭「保留 = 填充」或开启「忽略空白」）'),
    INVALID_UTF8: t('结果不是合法 UTF-8 文本，可把输出切换为 HEX 查看原始字节'),
    INVALID_HEX: t('HEX 输入含非法字符或长度为奇数'),
  };
  const [dir, setDir] = useState<'encode' | 'decode'>('encode');
  const [input, setInput] = useState('');
  const [inputKind, setInputKind] = useState<'text' | 'hex'>('text');
  const [outKind, setOutKind] = useState<'text' | 'hex'>('text');
  const [variant, setVariant] = useState<'standard' | 'url'>('standard');
  const [padding, setPadding] = useState(true);
  const [mimeWrap, setMimeWrap] = useState(false);
  const [ignoreWs, setIgnoreWs] = useState(true);

  const { value, error } = useMemo(() => {
    if (!input.trim()) return { value: '', error: '' };
    const o = { variant, padding, mimeWrap, ignoreWhitespace: ignoreWs };
    try {
      if (dir === 'encode') {
        const bytes = inputKind === 'hex' ? hexTextToBytes(input) : new TextEncoder().encode(input);
        return { value: bytesToBase64Text(bytes, o), error: '' };
      }
      if (outKind === 'hex') return { value: bytesToHexText(base64TextToBytes(input, o)), error: '' };
      return { value: base64ToUtf8(input, o), error: '' };
    } catch (e: any) {
      return { value: '', error: String(e?.message || e) };
    }
  }, [input, dir, inputKind, outKind, variant, padding, mimeWrap, ignoreWs]);

  const swap = () => {
    if (!value) return;
    setInput(value);
    setDir(dir === 'encode' ? 'decode' : 'encode');
  };

  const copy = () => { if (value) void navigator.clipboard?.writeText(value).catch(() => {}); };

  return (
    <div>
      <div className="row" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <div className="toggle">
          <button className={dir === 'encode' ? 'on' : ''} onClick={() => setDir('encode')}>{t('编码')}</button>
          <button className={dir === 'decode' ? 'on' : ''} onClick={() => setDir('decode')}>{t('解码')}</button>
        </div>
        <button className="btn sm" onClick={swap} disabled={!value}>⇄ {t('结果互换为输入')}</button>
        <div className="hint" style={{ margin: 0, marginLeft: 'auto' }}>
          {dir === 'encode' ? t('输入 → Base64 文本') : t('Base64 文本 → 输出')}
        </div>
      </div>

      <div className="row">
        <label>{dir === 'encode' ? t('输入（UTF-8 文本 / HEX 字节）') : t('输入（Base64 文本）')}</label>
        <textarea rows={4} value={input} onChange={(e) => setInput(e.target.value)}
          placeholder={dir === 'encode' ? t('例如：Hello 世界 或 48 65 6C 6C 6F') : t('例如：SGVsbG8=')} />
      </div>

      <div className="row">
        <div className="toolbox-opts">
          {dir === 'encode' && (
            <label className="cfg-inline">
              <input type="checkbox" checked={inputKind === 'hex'} onChange={(e) => setInputKind(e.target.checked ? 'hex' : 'text')} />
              {t('按 HEX 字节解析输入')}
            </label>
          )}
          {dir === 'decode' && (
            <label className="cfg-inline">
              <input type="checkbox" checked={outKind === 'hex'} onChange={(e) => setOutKind(e.target.checked ? 'hex' : 'text')} />
              {t('输出为 HEX 字节')}
            </label>
          )}
          <label className="cfg-inline">
            <input type="checkbox" checked={variant === 'url'} onChange={(e) => setVariant(e.target.checked ? 'url' : 'standard')} />
            URL-safe（-_）
          </label>
          <label className="cfg-inline">
            <input type="checkbox" checked={padding} onChange={(e) => setPadding(e.target.checked)} />
            {t('保留 = 填充')}
          </label>
          <label className="cfg-inline">
            <input type="checkbox" checked={ignoreWs} onChange={(e) => setIgnoreWs(e.target.checked)} />
            {t('解码忽略空白换行')}
          </label>
          <label className="cfg-inline">
            <input type="checkbox" checked={mimeWrap} onChange={(e) => setMimeWrap(e.target.checked)} />
            {t('MIME 每 76 字符折行')}
          </label>
        </div>
      </div>

      <div className="row">
        <label>{t('结果')}</label>
        <textarea rows={4} readOnly
          value={error ? (ERR_TEXT[error] || t('Base64 处理失败：{code}', { code: error })) : value}
          className={error ? 'toolbox-out err' : 'toolbox-out'} />
        <div className="row" style={{ display: 'flex', gap: 8, marginTop: 6 }}>
          <button className="btn sm" onClick={copy} disabled={!value}>{t('复制结果')}</button>
          <button className="btn sm" onClick={() => setInput('')}>{t('清空')}</button>
          {value && <div className="hint" style={{ margin: 0 }}>{t('{n} 个字符', { n: value.length })}</div>}
        </div>
      </div>
    </div>
  );
}

function JsonFormatTab() {
  const { t } = useI18n();
  const [input, setInput] = useState('');
  const [stripHttp, setStripHttp] = useState(true);
  const [compact, setCompact] = useState(false);

  const { value, error, httpLine } = useMemo(() => {
    if (!input.trim()) return { value: '', error: '', httpLine: '' };
    const { http, json } = parseJsonFromBytes(new TextEncoder().encode(input), stripHttp);
    const line = http.isHttp ? `${http.statusLine} · ${http.charset}` : '';
    if (!json.ok) return { value: '', error: json.error || 'INVALID_JSON', httpLine: line };
    return { value: JSON.stringify(json.value, null, compact ? 0 : 2), error: '', httpLine: line };
  }, [input, stripHttp, compact]);

  return (
    <div>
      <div className="row">
        <div className="toolbox-opts">
          <label className="cfg-inline">
            <input type="checkbox" checked={stripHttp} onChange={(e) => setStripHttp(e.target.checked)} />
            {t('剥离 HTTP 响应头，只格式化 body')}
          </label>
          <label className="cfg-inline">
            <input type="checkbox" checked={compact} onChange={(e) => setCompact(e.target.checked)} />
            {t('压缩为单行')}
          </label>
        </div>
      </div>
      <div className="row">
        <label>{t('输入（JSON 文本或完整 HTTP 响应）')}</label>
        <textarea rows={6} value={input} onChange={(e) => setInput(e.target.value)}
          placeholder={'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{"code":0,"data":{"token":"abc"}}'} />
      </div>
      {httpLine && <div className="hint">{httpLine}</div>}
      <div className="row">
        <label>{t('格式化结果')}</label>
        <textarea rows={6} readOnly className={error ? 'toolbox-out err' : 'toolbox-out'}
          value={error ? t('JSON 解析失败：{code}', { code: error }) : value} />
        <div className="row" style={{ display: 'flex', gap: 8, marginTop: 6 }}>
          <button className="btn sm" onClick={() => void navigator.clipboard?.writeText(value).catch(() => {})} disabled={!value}>
            {t('复制结果')}
          </button>
          <button className="btn sm" onClick={() => setInput('')}>{t('清空')}</button>
        </div>
      </div>
    </div>
  );
}
