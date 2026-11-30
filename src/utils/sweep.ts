/**
 * 变量递增扫描发送引擎。
 *
 * 报文模板中用一个变量字段标记「每次发送要递增的字节」：
 *   \[N:var(#name)]        大端（N 字节）
 *   \[N:re(var(#name))]     小端（N 字节）
 *
 * 关键点：变量字段与 \[N:calc(...)] 校验字段都按 token 顺序求值，
 * 校验字段看到的是「变量替换之后」的字节，因此每一帧的校验都是正确的。
 * 绝不能先算校验再改字节。
 */
import {
  evalComputedField,
  parseAsciiWithEscapes,
  parseHexWithEscapes,
  tokenize,
} from './conversions';
import { intToBytes } from './envelope';
import { tr } from '../i18n/strings';

export type FrameMode = 'ascii' | 'hex';

/** \[N:var(#name)] / \[N:re(var(#name))] 的字段表达式解析 */
const VAR_RE = /^(\d+):?(re)?\(?var\(#([A-Za-z0-9_-]+)\)\)?$/;

export function parseVarExpr(expr: string): { width: number; littleEndian: boolean; name: string } | null {
  const m = VAR_RE.exec(expr.trim());
  if (!m) return null;
  const width = parseInt(m[1], 10);
  if (!(width >= 1 && width <= 8)) {
    throw new Error(`变量字段宽度应为 1~8 字节（当前 ${width}）`);
  }
  return { width, littleEndian: !!m[2], name: m[3] };
}

/** 生成一个变量字段，如 \[1:var(#addr)] 或 \[2:re(var(#addr))] */
export function makeVarToken(name: string, width = 1, littleEndian = false): string {
  const w = Math.max(1, Math.min(8, Math.floor(width) || 1));
  const safeName = name.replace(/[^A-Za-z0-9_-]/g, '') || 'v';
  return `\\[${w}:${littleEndian ? 're(' : ''}var(#${safeName})${littleEndian ? ')' : ''}]`;
}

/** 返回模板里第一个变量字段的名字；没有则返回 null。tolerant 供 UI 预览使用。 */
export function findVarName(text: string, tolerant = false): string | null {
  for (const tk of tokenize(text, tolerant)) {
    if (tk.type !== 'field') continue;
    const v = parseVarExpr(tk.expr);
    if (v) return v.name;
  }
  return null;
}

/** UI 预览专用：任何解析异常都收敛为 null，绝不把用户输入变成渲染期异常。 */
export function safeFindVarName(text: string): string | null {
  try {
    return findVarName(text, true);
  } catch {
    return null;
  }
}

/** 把 value 代入模板，逐 token 生成一帧（校验字段基于替换后的字节重算） */
export function renderSweepFrame(
  text: string,
  mode: FrameMode,
  value: number,
  expectedName?: string
): Uint8Array {
  const out: number[] = [];
  let found = false;
  for (const tk of tokenize(text)) {
    if (tk.type === 'literal') {
      const part = mode === 'hex' ? parseHexWithEscapes(tk.value) : parseAsciiWithEscapes(tk.value);
      for (const b of part) out.push(b);
      continue;
    }
    const v = parseVarExpr(tk.expr);
    if (v) {
      if (expectedName && v.name !== expectedName) {
        throw new Error(`模板变量名 #${v.name} 与方案设置的 #${expectedName} 不一致`);
      }
      for (const b of intToBytes(value, v.width, v.littleEndian)) out.push(b);
      found = true;
      continue;
    }
    // 动态校验字段：preceding 是「本字段之前已生成的全部字节」，含刚替换的变量
    for (const b of evalComputedField(tk.expr, Uint8Array.from(out))) out.push(b);
  }
  if (!found) throw new Error(tr('模板中缺少变量字段 \\[N:var(#name)]'));
  return Uint8Array.from(out);
}

type Atom = { kind: 'byte'; value: number } | { kind: 'field'; expr: string };

function toAtoms(text: string, mode: FrameMode): Atom[] {
  const atoms: Atom[] = [];
  for (const tk of tokenize(text)) {
    if (tk.type === 'literal') {
      const part = mode === 'hex' ? parseHexWithEscapes(tk.value) : parseAsciiWithEscapes(tk.value);
      for (const b of part) atoms.push({ kind: 'byte', value: b });
    } else {
      atoms.push({ kind: 'field', expr: tk.expr });
    }
  }
  return atoms;
}

function atomsToText(atoms: Atom[]): string {
  return atoms
    .map((a) =>
      a.kind === 'byte' ? `\\x${a.value.toString(16).toUpperCase().padStart(2, '0')}` : `\\[${a.expr}]`
    )
    .join('');
}

/**
 * 把「原样报文」自动改写成带变量字段的模板（点选字节 -> 生成占位符）。
 *
 * 做法：把所有字面字节统一重新编码成 \xHH，校验字段原样保留为 token；
 * 然后在指定字节偏移处删掉 width 个字节、插入变量字段。
 * 这样偏移量按「最终输出的字节」计，与用户看到的帧完全一致。
 */
export function insertVariableAt(
  text: string,
  mode: FrameMode,
  offset: number,
  width: number,
  name: string,
  littleEndian = false
): string {
  const w = Math.max(1, Math.min(8, Math.floor(width) || 1));
  const off = Math.max(0, Math.floor(offset) || 0);
  const atoms = toAtoms(text, mode);

  // 计算每个 atom 在「最终输出字节流」里占的跨度：
  // 字面字节 = 1，已有变量字段 = 其宽度 N，校验字段 = 0（占位，不占字节位置）
  const spans = atoms.map((a) => {
    const size = a.kind === 'byte' ? 1 : parseVarExpr(a.expr)?.width ?? 0;
    return size;
  });
  const totalBytes = spans.reduce((s, n) => s + n, 0);
  if (off >= totalBytes) {
    throw new Error(`字节偏移 ${off} 超出报文范围（共 ${totalBytes} 字节）`);
  }

  // 定位覆盖 [off, off + w) 的 atom 区间；已有变量字段按整段替换，校验字段不可跨越
  let cursor = 0;
  let i = 0;
  while (i < atoms.length && cursor + spans[i] <= off) {
    cursor += spans[i];
    i++;
  }
  if (cursor !== off) {
    throw new Error(`字节偏移 ${off} 落在多字节变量字段中间，请从字段起始字节选起`);
  }
  let need = w;
  let j = i;
  while (need > 0 && j < atoms.length) {
    const a = atoms[j];
    if (a.kind === 'field' && !parseVarExpr(a.expr)) break; // 校验字段：不能跨越
    if (spans[j] > need) break; // 无法切分多字节变量字段
    need -= spans[j];
    j++;
  }
  if (need > 0) {
    throw new Error(`从字节 ${off} 起不足 ${w} 个可替换字节（变量字段不能跨越校验字段）`);
  }

  const expr = makeVarToken(name, w, littleEndian).slice(2, -1); // 去掉 \[ 与 ]
  atoms.splice(i, j - i, { kind: 'field', expr });
  return atomsToText(atoms);
}

/**
 * 列出模板里「可点选的字节槽位」及其在最终输出字节流中的偏移。
 * 校验字段占 0 字节（运行时才产生），因此不出现在槽位里，
 * UI 用同一套偏移调用 insertVariableAt() 才不会错位。
 */
export interface ByteSlot {
  offset: number;
  byte: number | null; // null = 已有变量字段
  varWidth?: number;
}

export function templateByteSlots(text: string, mode: FrameMode, tolerant = false): ByteSlot[] {
  const out: ByteSlot[] = [];
  for (const tk of tokenize(text, tolerant)) {
    if (tk.type === 'literal') {
      const part = mode === 'hex' ? parseHexWithEscapes(tk.value) : parseAsciiWithEscapes(tk.value);
      for (const b of part) out.push({ offset: out.length, byte: b });
      continue;
    }
    const v = parseVarExpr(tk.expr);
    if (v) {
      for (let i = 0; i < v.width; i++) out.push({ offset: out.length, byte: null, varWidth: v.width });
    }
    // 其它字段（calc 校验）跨度为 0，不占槽位
  }
  return out;
}

/** 生成 [start, end] 区间内按 step 递增的取值序列（含 end 落在步长上的情况） */
export function sweepValues(start: number, end: number, step: number): number[] {
  const s = Math.trunc(start);
  const e = Math.trunc(end);
  const st = Math.trunc(step) || 1;
  if (st <= 0) throw new Error(tr('步长必须大于 0'));
  if (e < s) throw new Error(tr('最大值不能小于起始值'));
  const out: number[] = [];
  for (let v = s; v <= e; v += st) {
    out.push(v);
    if (out.length > 65536) throw new Error(tr('变量序列超过 65536 项，请缩小范围或增大步长'));
  }
  return out;
}

/** 预览前 limit 帧（UI 用，不发送） */
export function previewSweep(
  text: string,
  mode: FrameMode,
  start: number,
  end: number,
  step: number,
  varName: string,
  limit = 6
): { values: number[]; frames: Uint8Array[]; total: number; error: string } {
  try {
    const values = sweepValues(start, end, step);
    const frames = values.slice(0, limit).map((v) => renderSweepFrame(text, mode, v, varName));
    return { values, frames, total: values.length, error: '' };
  } catch (err: any) {
    return { values: [], frames: [], total: 0, error: err?.message || String(err) };
  }
}

/** 把数值格式化成 0xNN（用于进度 / 预览显示） */
export function hexValue(v: number): string {
  const n = Number.isFinite(v) ? Math.trunc(v) : 0;
  return '0x' + (n < 0 ? 0 : n).toString(16).toUpperCase().padStart(2, '0');
}
