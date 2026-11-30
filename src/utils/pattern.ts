// 自动应答模式引擎：接收报文匹配 + 变量捕获 + 回复报文构造。
//
// 接收模式（match）字段语法（其余字面量沿用 \xHH 等转义）：
//   \[N:#name]                 捕获 N 字节到变量 name（N 最大 255）
//   \[N]                       跳过 N 字节（通配符，不校验、不捕获；N 最大 255）
//   \[N:calc(start,end,ALGO)]  对“前面已匹配的字节”计算校验，并与收到的 N 字节逐字节比对
//   \[N:re(calc(...))]         同上，但按小端（低字节在前）比对
//
// 回复模式（reply）字段语法：
//   \[N:gets(#name)]           填入捕获变量 name 的原始字节（N 必须与捕获宽度一致，最大 255）
//   \[N:re(gets(#name))]       同上，但字节序翻转
//   \[var(#name)]              插入全局变量表 / 内置变量的值（按变量编码，无宽度限制）
//   \[N:calc(...)] / \[N:re(calc(...))]  对“前面已生成的回复字节”计算校验并写入 N 字节
//
// 宽度分级：capture / skip / gets 只是字节切片，可放宽到 255（长 token、JSON 片段）；
// calc 校验字段输出的是校验值（最多 32/64 位），必须保持 1~8。见 MAX_*_WIDTH。
// 设计要点：模式要求“整帧精确匹配”（消耗字节数 === 收到字节数），避免长报文被短模式误命中。

import { evalComputedField, parseAsciiWithEscapes, parseHexWithEscapes, tokenize, VAR_REF_RE } from './conversions';
import { tr } from '../i18n/strings';

export type PatternMode = 'ascii' | 'hex';

export type MatchToken =
  | { type: 'literal'; bytes: Uint8Array }
  | { type: 'skip'; width: number }
  | { type: 'capture'; width: number; name: string }
  | { type: 'verify'; width: number; expr: string };

/** short=数据尚未到齐（可等待更多字节）；mismatch=内容/校验明确不符（可排除该规则） */
export type FailureKind = 'short' | 'mismatch';

export interface MatchResult {
  matched: boolean;
  vars: Record<string, Uint8Array>;
  consumed: number;
  reason?: string;
  failureKind?: FailureKind;
  /** short 发生前，是否已有 literal/verify 这类“明确字节约束”成功匹配（通配符不算锚定） */
  anchored?: boolean;
}

export interface StreamMatchResult extends MatchResult {
  offset: number; // 帧在缓冲区中的起始下标（用于跳过前导噪声）
}

export interface StreamProbe {
  match: StreamMatchResult | null;
  hasPending: boolean; // 存在某个起始位置因数据不足而“尚未判定”
}

const HEAD_RE = /^(\d+):?(re)?/;
const VAR_RE = /^#([A-Za-z_]\w*)$/;
const GETS_RE = /^gets\(#([A-Za-z_]\w*)\)$/;

/** capture / skip / gets 是纯字节切片，放宽到 255 字节以支持长 token 与 JSON 片段。 */
export const MAX_CAPTURE_WIDTH = 255;
/** calc 校验字段输出的是校验值，最多 32/64 位，仍限制 1~8 字节。 */
export const MAX_CHECKSUM_WIDTH = 8;

function parseHead(expr: string, maxWidth = MAX_CAPTURE_WIDTH): { width: number; re: boolean; rest: string } {
  const m = HEAD_RE.exec(expr);
  if (!m) throw new Error(`无效的字段 \[${expr}]（缺少宽度 N）`);
  const width = parseInt(m[1], 10);
  if (!(width >= 1 && width <= maxWidth)) throw new Error(`字段宽度应为 1~${maxWidth}（当前 ${width}）`);
  return { width, re: !!m[2], rest: expr.slice(m[0].length) };
}

function parseLiteral(literal: string, mode: PatternMode): Uint8Array {
  return mode === 'hex' ? parseHexWithEscapes(literal) : parseAsciiWithEscapes(literal);
}

/** 去掉包裹整个字符串的一层或多层括号，便于识别 gets(#name) 这类写法。 */
function stripOuterParens(input: string): string {
  let s = input.trim();
  while (s.startsWith('(') && s.endsWith(')')) {
    let depth = 0;
    let wraps = true;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '(') depth++;
      else if (s[i] === ')') {
        depth--;
        if (depth === 0 && i !== s.length - 1) {
          wraps = false;
          break;
        }
      }
    }
    if (!wraps) break;
    s = s.slice(1, -1).trim();
  }
  return s;
}

/** 把接收模式字符串编译为可复用的 token 序列；语法错误在此抛出。 */
export function compileMatchPattern(pattern: string, mode: PatternMode): MatchToken[] {
  const tokens: MatchToken[] = [];
  for (const t of tokenize(pattern)) {
    if (t.type === 'literal') {
      const bytes = parseLiteral(t.value, mode);
      if (bytes.length) tokens.push({ type: 'literal', bytes });
      continue;
    }
    // 先按「捕获上限」解析，等识别出字段类型后再对 calc 校验字段收紧到 1~8。
    // 这样 \[255:#token] 可捕获 255 字节，而 \[255:calc(...)] 仍会明确报错。
    const { width, rest } = parseHead(t.expr, MAX_CAPTURE_WIDTH);
    const normalized = stripOuterParens(rest);
    const cap = VAR_RE.exec(normalized);
    if (cap) {
      tokens.push({ type: 'capture', width, name: cap[1] });
      continue;
    }
    if (!rest) {
      tokens.push({ type: 'skip', width });
      continue;
    }
    if (rest.includes('calc(')) {
      if (width > MAX_CHECKSUM_WIDTH) {
        throw new Error(`校验字段宽度应为 1~${MAX_CHECKSUM_WIDTH}（当前 ${width}）`);
      }
      tokens.push({ type: 'verify', width, expr: t.expr });
      continue;
    }
    throw new Error(`接收模式不支持的字段 \[${t.expr}]（应为 #变量 / 空 / calc(...)）`);
  }
  if (tokens.length === 0) throw new Error(tr('接收模式为空'));
  return tokens;
}

/**
 * 用编译后的模式匹配数据。
 * - allowTrailing=false（默认）：要求整帧精确匹配，尾部多余字节视为失败。
 * - allowTrailing=true：只要模式从 data 起始处完整匹配即成功，尾部字节留给后续帧处理（流式拼帧）。
 */
export function matchPattern(tokens: MatchToken[], data: Uint8Array, allowTrailing = false): MatchResult {
  const vars: Record<string, Uint8Array> = {};
  let cursor = 0;
  // 通配符（capture/skip）匹配不构成“锚定”：任何字节都满足，不能据此认定帧已开始。
  // 只有 literal/verify 的字节被实际比对通过，才是该位置确为帧起点的证据。
  let anchored = false;
  const fail = (reason: string, failureKind: FailureKind): MatchResult => ({
    matched: false,
    vars,
    consumed: cursor,
    reason,
    failureKind,
    anchored,
  });

  for (const tok of tokens) {
    if (tok.type === 'literal') {
      // 先比对已到达的字节；只有“已有部分全部一致但仍未到齐”才算 short，
      // 否则尾部滑动窗口会因首字节不符而永远标记待定，导致缓冲区无法清空。
      const avail = Math.min(tok.bytes.length, data.length - cursor);
      for (let i = 0; i < avail; i++) {
        if (data[cursor + i] !== tok.bytes[i]) return fail(tr('字面量不匹配'), 'mismatch');
        anchored = true;
      }
      if (avail < tok.bytes.length) return fail(tr('数据长度不足（字面量）'), 'short');
      cursor += tok.bytes.length;
      continue;
    }
    if (tok.type === 'skip') {
      if (data.length - cursor < tok.width) return fail(tr('数据长度不足（通配字段）'), 'short');
      cursor += tok.width;
      continue;
    }
    if (tok.type === 'capture') {
      if (data.length - cursor < tok.width) return fail(tr('数据长度不足（变量字段）'), 'short');
      vars[tok.name] = data.slice(cursor, cursor + tok.width);
      cursor += tok.width;
      continue;
    }
    // verify：对“已匹配前的字节”计算校验，与收到的字段比对。
    // 与 literal 同理，先比对已到达字节，避免尾部误判为待定。
    let expected: Uint8Array;
    try {
      expected = evalComputedField(tok.expr, data.slice(0, cursor));
    } catch (e: any) {
      return fail(`校验计算失败：${e?.message || e}`, 'mismatch');
    }
    const avail = Math.min(tok.width, data.length - cursor);
    for (let i = 0; i < avail; i++) {
      if (data[cursor + i] !== expected[i]) return fail(tr('校验字段不匹配'), 'mismatch');
      anchored = true;
    }
    if (avail < tok.width) return fail(tr('数据长度不足（校验字段）'), 'short');
    cursor += tok.width;
  }

  if (!allowTrailing && cursor !== data.length) {
    return fail(`长度不符：模式消耗 ${cursor} 字节，实际收到 ${data.length} 字节`, 'mismatch');
  }
  return { matched: true, vars, consumed: cursor };
}

/**
 * 流式缓冲探针：允许帧前有噪声字节，逐字节滑动窗口尝试匹配。
 * - 任一位置完整匹配 → 返回 match（含 offset 与 consumed，用于消费该帧）
 * - 否则若存在“数据不足”的位置 → hasPending=true，应等待后续字节
 */
export function probeBuffer(tokens: MatchToken[], data: Uint8Array): StreamProbe {
  let hasPending = false;
  for (let off = 0; off < data.length; off++) {
    const r = matchPattern(tokens, data.subarray(off), true);
    if (r.matched) return { match: { ...r, offset: off }, hasPending: false };
    // 仅在“有明确字节约束已匹配”时才认作待定；纯通配符开头的短数据不算，
    // 否则以 capture 开头的模式会让缓冲区尾部恒有待定、永不因静默清空。
    if (r.failureKind === 'short' && r.anchored) hasPending = true;
  }
  return { match: null, hasPending };
}

/** 用捕获变量构造回复报文；字段复用 conversions 的校验字段求值器。 */
export function buildReply(pattern: string, mode: PatternMode, vars: Record<string, Uint8Array>): Uint8Array {
  const out: number[] = [];
  for (const t of tokenize(pattern)) {
    if (t.type === 'literal') {
      for (const b of parseLiteral(t.value, mode)) out.push(b);
      continue;
    }
    // 全局变量引用：\[var(#name)] 直接按变量编码插入字节，无宽度限制。
    // vars 由调用方合并（帧内捕获优先 > 全局变量表），因此与 gets(#name) 可混用。
    const ref = VAR_REF_RE.exec(stripOuterParens(t.expr));
    if (ref) {
      const name = ref[1];
      const value = vars[name];
      if (!value) throw new Error(`回复模式引用了未定义的变量 #${name}`);
      for (const b of value) out.push(b);
      continue;
    }
    // gets 回填最多 255 字节；calc 分支不使用此 width，由 evalComputedField 自行按 1~8 校验。
    const { width, re, rest } = parseHead(t.expr, MAX_CAPTURE_WIDTH);
    const get = GETS_RE.exec(stripOuterParens(rest));
    if (get) {
      const name = get[1];
      const value = vars[name];
      if (!value) throw new Error(`回复模式引用了未捕获的变量 #${name}`);
      if (value.length !== width) {
        throw new Error(`变量 #${name} 捕获 ${value.length} 字节，与回复字段宽度 ${width} 不符`);
      }
      const bytes = re ? [...value].reverse() : [...value];
      for (const b of bytes) out.push(b);
      continue;
    }
    // calc(...) 等表达式字段：对“已生成的回复字节”计算
    for (const b of evalComputedField(t.expr, Uint8Array.from(out))) out.push(b);
  }
  return Uint8Array.from(out);
}
