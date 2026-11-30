// 字节 / 文本 转换与发送输入解析工具
// 渲染进程无 Node Buffer，统一使用 Uint8Array。

import { computeChecksumByName } from './checksum';
import { tr } from '../i18n/strings';

const HEX_RE = /^[0-9a-fA-F]{1,2}$/;
const utf8 = new TextEncoder();

/**
 * 全局变量引用字段：\[var(#name)]（不带宽度 N，按变量编码插入原始字节）。
 * 与扫描用的 \[N:var(#name)] 区分：后者必须带数字宽度，由 sweep.ts 处理。
 * 允许 $ 前缀供内置变量使用。
 */
export const VAR_REF_RE = /^var\(#([A-Za-z_$][\w$]*)\)$/;

// ---------- 动态校验字段解析 ----------
// 语法：\[N:flags(EXPR)]
//   N      : 输出字节数（必填，1~8）
//   flags  : 可选，目前支持 re（翻转字节序 / 小端输出）
//   EXPR   : 至少包含一个 calc(start,end,ALGO)，可叠加算术运算
//            calc 对“本字段之前已生成的字节”按区间 [start, end] 计算校验，
//            end 为 -1 表示“到校验码前一位”（即前面全部字节）
//            算术支持 + - * / % & | ^ 与括号、十六进制（0x..），例如 (calc(0,-1,xor)+0xFE)
// 例：\x01\x06\x01\x01\x00\x01\[2:re(calc(0,-1,CRC16_MODBUS))]
//     \x01\x06\x01\x01\x00\x01\[1:(calc(0,-1,xor)+0xFE)]
// 字段内部采用手工解析（见 evalComputedField），避免 flags 字母与 calc 关键字冲突。

export type Token = { type: 'literal'; value: string } | { type: 'field'; expr: string };

/**
 * 把输入切成字面量与动态字段。
 *
 * tolerant=true 供「预览」路径使用：写到一半的 \[ 字段（尚未输入结束符 ]）
 * 会被当作普通文本返回，而不是抛异常。渲染期调用绝不能因为用户正在敲键盘
 * 就把整个 React 树击穿到 ErrorBoundary —— 这是 v1.7 输入 "[]" 白屏的根因。
 * 发送路径保持 strict，未闭合字段仍然明确报错，避免静默把半个字段当明文发出。
 */
export function tokenize(text: string, tolerant = false): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let litStart = 0;
  while (i < text.length) {
    if (text[i] === '\\' && text[i + 1] === '[') {
      if (i > litStart) tokens.push({ type: 'literal', value: text.slice(litStart, i) });
      let j = i + 2;
      while (j < text.length && text[j] !== ']') j++;
      if (j >= text.length) {
        if (tolerant) {
          tokens.push({ type: 'literal', value: text.slice(i) });
          return tokens;
        }
        throw new Error(tr('计算校验字段缺少结束符 ]'));
      }
      tokens.push({ type: 'field', expr: text.slice(i + 2, j) });
      i = j + 1;
      litStart = i;
    } else {
      i++;
    }
  }
  if (litStart < text.length) tokens.push({ type: 'literal', value: text.slice(litStart) });
  return tokens;
}

/**
 * 安全算术表达式求值（仅允许数字、括号与 + - * / % & | ^，无 eval）。
 * 用于动态校验字段中 calc(...) 之外的运算，例如 (calc(0,-1,xor)+0xFE)。
 */
function evalArithmetic(expr: string): number {
  let pos = 0;
  const skip = () => {
    while (pos < expr.length && /\s/.test(expr[pos])) pos++;
  };
  const parseExpr = (): number => {
    let v = parseTerm();
    skip();
    while (expr[pos] === '+' || expr[pos] === '-') {
      const op = expr[pos++];
      skip();
      const rhs = parseTerm();
      v = op === '+' ? v + rhs : v - rhs;
    }
    return v;
  };
  const parseTerm = (): number => {
    let v = parseFactor();
    skip();
    while (expr[pos] === '*' || expr[pos] === '/' || expr[pos] === '%') {
      const op = expr[pos++];
      skip();
      const rhs = parseFactor();
      if (op === '*') v *= rhs;
      else if (op === '/') v = Math.trunc(v / rhs);
      else v %= rhs;
    }
    return v;
  };
  const parseFactor = (): number => {
    let v = parseUnary();
    skip();
    while (expr[pos] === '&' || expr[pos] === '|' || expr[pos] === '^') {
      const op = expr[pos++];
      skip();
      const rhs = parseUnary();
      if (op === '&') v = v & rhs;
      else if (op === '|') v = v | rhs;
      else v = v ^ rhs;
    }
    return v;
  };
  const parseUnary = (): number => {
    skip();
    if (expr[pos] === '-') {
      pos++;
      return -parseUnary();
    }
    if (expr[pos] === '+') {
      pos++;
      return parseUnary();
    }
    return parsePrimary();
  };
  const parsePrimary = (): number => {
    skip();
    if (expr[pos] === '(') {
      pos++;
      const v = parseExpr();
      skip();
      if (expr[pos] !== ')') throw new Error(tr('表达式括号不匹配'));
      pos++;
      return v;
    }
    let startp = pos;
    if (expr[pos] === '0' && (expr[pos + 1] === 'x' || expr[pos + 1] === 'X')) {
      pos += 2;
      while (pos < expr.length && /[0-9a-fA-F]/.test(expr[pos])) pos++;
      return parseInt(expr.slice(startp, pos), 16);
    }
    while (pos < expr.length && /[0-9]/.test(expr[pos])) pos++;
    if (pos === startp) throw new Error(tr('表达式中含无法解析的字符'));
    return parseInt(expr.slice(startp, pos), 10);
  };
  const result = parseExpr();
  skip();
  if (pos < expr.length) throw new Error(tr('表达式存在多余字符'));
  return result;
}

/** 根据字段表达式与“前面已生成的字节”计算待插入的校验字节 */
export function evalComputedField(expr: string, preceding: Uint8Array): Uint8Array {
  // 手工解析，避免 flags（字母）与 calc 关键字冲突：
  //   head = "N" | "N:" | "N:re"（锚定在开头）；其后为算术表达式，表达式内可含 calc(start,end,ALGO)
  //   注意：冒号与 re 必须各自可选（:?(re)?），否则 N:calc(...) 中单独的冒号会残留在表达式里
  const headMatch = /^(\d+):?(re)?/.exec(expr);
  if (!headMatch) throw new Error(`无效的校验字段：\[${expr}]（缺少宽度 N）`);
  const width = parseInt(headMatch[1], 10);
  if (!(width >= 1 && width <= 8)) throw new Error(`校验字段宽度应为 1~8 字节（当前 ${width}）`);
  const flags = (headMatch[2] || '').toLowerCase();

  // head 之后的部分才是算术表达式（可能以 '(' 开头，如 (calc(...)+0xFE)）
  const rest = expr.slice(headMatch[0].length);
  const calcIdx = rest.indexOf('calc(');
  if (calcIdx < 0) throw new Error(`无效的校验字段：\[${expr}]（缺少 calc(...)）`);
  // calc(...) 内不含嵌套括号，故 calc( 之后第一个 ) 即为结束；
  // 不能用 lastIndexOf，因为外层分组（如 (calc(...)+0xFE)）也可能带括号。
  const calcClose = rest.indexOf(')', calcIdx + 5);
  if (calcClose < 0) throw new Error(`无效的校验字段：\[${expr}]（calc 括号不匹配）`);
  const inner = rest.slice(calcIdx + 5, calcClose);

  // inner：start,end,ALGO
  const parts = inner.split(',').map((s) => s.trim());
  if (parts.length !== 3) throw new Error(`校验字段参数应为 start,end,ALGO（当前 ${inner}）`);
  const start = parseInt(parts[0], 10);
  const endRaw = parseInt(parts[1], 10);
  const algoName = parts[2];

  const len = preceding.length;
  const end = endRaw === -1 ? len - 1 : endRaw;
  if (len === 0) throw new Error(tr('校验字段前无可计算的数据'));
  let s = Math.max(0, Math.min(start, len - 1));
  let e = Math.max(0, Math.min(end, len - 1));
  if (s > e) [s, e] = [e, s];
  const slice = preceding.subarray(s, e + 1);

  const checksum = computeChecksumByName(algoName, slice);
  if (checksum === null) throw new Error(`不支持的校验算法：${algoName}`);

  // 把 calc(...) 替换为计算值，再对整段表达式求值（支持 + - * / % & | ^ 与括号）
  const exprForEval = rest.slice(0, calcIdx) + checksum.toString() + rest.slice(calcClose + 1);
  const value = evalArithmetic(exprForEval);

  // 按宽度输出字节；re=翻转（小端，低字节在前），否则大端
  const out = new Uint8Array(width);
  for (let k = 0; k < width; k++) {
    out[flags.includes('re') ? k : width - 1 - k] = (value >>> (k * 8)) & 0xff;
  }
  return out;
}

/**
 * 解析发送输入为 Uint8Array。
 * - mode='ascii'：按文本编码，支持转义 \n \r \t \0 \\ \xHH \uXXXX
 * - mode='hex'  ：按十六进制解析（空格/逗号分隔或连续），同样支持 \xHH 转义
 * 两种情况都支持动态校验字段 \[N:re(calc(start,end,ALGO))]（见上方说明）。
 */
export function parseSendInput(
  text: string,
  mode: 'ascii' | 'hex',
  vars?: Record<string, Uint8Array>,
): Uint8Array {
  const tokens = tokenize(text);
  const out: number[] = [];
  for (const t of tokens) {
    // 全局变量引用：只做字节插入，绝不把变量值送进 evalComputedField（防表达式注入）
    if (t.type === 'field') {
      const ref = VAR_REF_RE.exec(t.expr.trim());
      if (ref) {
        const name = ref[1];
        const bytes = vars?.[name];
        if (!bytes) throw new Error(tr('变量 #{name} 未定义或值无法编码', { name }));
        for (const b of bytes) out.push(b);
        continue;
      }
    }
    const part = t.type === 'literal'
      ? mode === 'hex'
        ? parseHexWithEscapes(t.value)
        : parseAsciiWithEscapes(t.value)
      : evalComputedField(t.expr, Uint8Array.from(out));
    for (const b of part) out.push(b);
  }
  return Uint8Array.from(out);
}

export function parseAsciiWithEscapes(text: string): Uint8Array {
  const out: number[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\' && i + 1 < text.length) {
      const next = text[i + 1];
      switch (next) {
        case 'n': out.push(0x0a); i += 2; continue;
        case 'r': out.push(0x0d); i += 2; continue;
        case 't': out.push(0x09); i += 2; continue;
        case '0': out.push(0x00); i += 2; continue;
        case '\\': out.push(0x5c); i += 2; continue;
        case 'x': {
          const hex = text.substr(i + 2, 2);
          if (/^[0-9a-fA-F]{2}$/.test(hex)) {
            out.push(parseInt(hex, 16));
            i += 4;
            continue;
          }
          break;
        }
        case 'u': {
          const hex = text.substr(i + 2, 4);
          if (/^[0-9a-fA-F]{4}$/.test(hex)) {
            const cp = parseInt(hex, 16);
            const b = utf8.encode(String.fromCodePoint(cp));
            for (const x of b) out.push(x);
            i += 6;
            continue;
          }
          break;
        }
      }
    }
    // 普通字符：UTF-8 编码
    const codePoint = text.codePointAt(i)!;
    const b = utf8.encode(String.fromCodePoint(codePoint));
    for (const x of b) out.push(x);
    i += codePoint > 0xffff ? 2 : 1;
  }
  return Uint8Array.from(out);
}

export function parseHexWithEscapes(text: string): Uint8Array {
  const out: number[] = [];
  let i = 0;
  const tokens: Array<{ type: 'esc' | 'hex'; value: string }> = [];
  while (i < text.length) {
    if (text[i] === '\\' && text[i + 1] === 'x') {
      const hex = text.substr(i + 2, 2);
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        tokens.push({ type: 'esc', value: hex });
        i += 4;
        continue;
      }
    }
    // 收集连续的非分隔符字符作为 hex token
    let hexBuf = '';
    while (i < text.length && !' \t\r\n,;'.includes(text[i]) && !(text[i] === '\\' && text[i + 1] === 'x')) {
      hexBuf += text[i];
      i++;
    }
    // 跳过分隔符
    while (i < text.length && ' \t\r\n,;'.includes(text[i])) i++;
    if (hexBuf) tokens.push({ type: 'hex', value: hexBuf });
  }
  for (const t of tokens) {
    if (t.type === 'esc') {
      out.push(parseInt(t.value, 16));
    } else {
      const clean = t.value.replace(/\s+/g, '');
      if (clean.length % 2 !== 0) {
        throw new Error(`十六进制长度必须为偶数（当前 "${t.value}"）`);
      }
      for (let k = 0; k < clean.length; k += 2) {
        const byte = clean.substr(k, 2);
        if (!HEX_RE.test(byte)) throw new Error(`非法十六进制字节 "${byte}"`);
        out.push(parseInt(byte, 16));
      }
    }
  }
  return Uint8Array.from(out);
}

/** Uint8Array -> 带空格的十六进制字符串 */
export function bufferToHex(buf: Uint8Array, group = 2, sep = ' '): string {
  const parts: string[] = [];
  for (let i = 0; i < buf.length; i += group) {
    const slice = buf.subarray(i, i + group);
    parts.push([...slice].map((b) => b.toString(16).padStart(2, '0')).join(''));
  }
  return parts.join(sep).toUpperCase();
}

/** Uint8Array -> 可打印 ASCII，不可打印字符显示为点号 */
export function bufferToAscii(buf: Uint8Array): string {
  let s = '';
  for (const b of buf) {
    if (b >= 0x20 && b < 0x7f) s += String.fromCharCode(b);
    else if (b === 0x0d) s += '\\r';
    else if (b === 0x0a) s += '\\n';
    else if (b === 0x09) s += '\\t';
    else s += '.';
  }
  return s;
}

/** 可读多行展示：HEX 与 ASCII 并排（类似 Wireshark） */
export function bufferToDump(buf: Uint8Array, offset = 0): string {
  const lines: string[] = [];
  for (let i = 0; i < buf.length; i += 16) {
    const slice = buf.subarray(i, i + 16);
    const hex = [...slice].map((b) => b.toString(16).padStart(2, '0')).join(' ').padEnd(16 * 3 - 1, ' ');
    const asc = [...slice].map((b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : '.')).join('');
    const addr = (offset + i).toString(16).padStart(8, '0');
    lines.push(`${addr}  ${hex}  ${asc}`);
  }
  return lines.join('\n');
}
