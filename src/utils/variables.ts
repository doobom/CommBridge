/**
 * 全局变量表纯函数层。
 *
 * 变量是「跨报文 / 跨会话」的命名值：发送框用 \[var(#name)] 引用，
 * 自动应答可用 \[N:#name] 捕获后写入、再用 \[var(#name)] / \[N:gets(#name)] 回填。
 * 与「帧内局部变量」（matchPattern 返回的 vars，一次匹配用完即弃）互补。
 *
 * 安全边界：
 *  - 变量名严格白名单，值有长度上限，防止撑爆 commbridge.config.json；
 *  - 变量值只做「字节插入」，绝不进入 evalArithmetic / evalComputedField，杜绝表达式注入；
 *  - readonly 变量不允许自动应答覆盖，persist=false 的变量不写盘。
 */
import type { Variable, VariableEncoding } from '../types';

export const MAX_VARIABLE_NAME = 64;
/** 编码后的字节上限；也覆盖 \[255:#token] 这类长捕获值 */
export const MAX_VARIABLE_VALUE = 4096;

export const VAR_NAME_RE = /^[A-Za-z_]\w*$/;

export const VARIABLE_ENCODINGS: VariableEncoding[] = [
  'utf8', 'hex', 'u8', 'u16le', 'u16be', 'u32le', 'u32be',
];

export function makeVariableId(): string {
  return `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export type VarNameError = '' | 'EMPTY' | 'INVALID' | 'TOO_LONG' | 'DUPLICATE';

export function checkVariableName(name: string, list: Variable[], selfId?: string): VarNameError {
  const n = name.trim();
  if (!n) return 'EMPTY';
  if (n.length > MAX_VARIABLE_NAME) return 'TOO_LONG';
  if (!VAR_NAME_RE.test(n)) return 'INVALID';
  if (list.some((v) => v.name === n && v.id !== selfId)) return 'DUPLICATE';
  return '';
}

/** 从配置文件 / 工作区快照规整变量表：丢弃非法项、去重、补齐默认值。 */
export function normalizeVariables(raw: unknown): Variable[] {
  if (!Array.isArray(raw)) return [];
  const out: Variable[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const name = typeof o.name === 'string' ? o.name.trim() : '';
    if (!VAR_NAME_RE.test(name) || name.length > MAX_VARIABLE_NAME || seen.has(name)) continue;
    seen.add(name);
    out.push({
      id: typeof o.id === 'string' && o.id ? o.id : makeVariableId(),
      name,
      value: typeof o.value === 'string' ? o.value.slice(0, MAX_VARIABLE_VALUE) : '',
      encoding: VARIABLE_ENCODINGS.includes(o.encoding as VariableEncoding)
        ? (o.encoding as VariableEncoding)
        : 'utf8',
      readonly: o.readonly === true,
      persist: o.persist !== false,
      updatedAt: typeof o.updatedAt === 'number' && Number.isFinite(o.updatedAt)
        ? o.updatedAt
        : Date.now(),
    });
  }
  return out;
}

export function upsertVariable(list: Variable[], v: Variable): Variable[] {
  const i = list.findIndex((x) => x.id === v.id);
  if (i < 0) return [...list, v];
  const next = list.slice();
  next[i] = v;
  return next;
}

export function removeVariable(list: Variable[], id: string): Variable[] {
  return list.filter((v) => v.id !== id);
}

export function findVariable(list: Variable[], name: string): Variable | undefined {
  return list.find((v) => v.name === name);
}

// ---------- 编码：变量值 -> 字节 ----------

function parseNumberLiteral(s: string): number {
  const t = s.trim();
  if (!t) throw new Error('empty number');
  const n = /^[-+]?0[xX][0-9a-fA-F]+$/.test(t) ? Number.parseInt(t, 16)
    : /^[-+]?\d+$/.test(t) ? Number.parseInt(t, 10)
      : Number.NaN;
  if (!Number.isFinite(n)) throw new Error(`invalid number: ${s}`);
  return n;
}

function intToBytes(value: number, width: number, littleEndian: boolean): Uint8Array {
  const max = 2 ** (8 * width);
  if (!Number.isSafeInteger(value) || value < 0 || value >= max) {
    throw new Error(`number out of range for ${width}-byte encoding: ${value}`);
  }
  const out = new Uint8Array(width);
  let n = BigInt(value);
  for (let i = 0; i < width; i++) {
    out[littleEndian ? i : width - 1 - i] = Number(n & 0xffn);
    n >>= 8n;
  }
  return out;
}

function hexToBytes(s: string): Uint8Array {
  const clean = s.replace(/0[xX]/g, '').replace(/[\s,;_-]/g, '');
  if (clean.length % 2 !== 0) throw new Error('hex length must be even');
  if (!/^[0-9a-fA-F]*$/.test(clean)) throw new Error('invalid hex characters');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** 按变量编码把值序列化为字节；非法值明确抛错，不静默发空帧。 */
export function encodeVariable(v: Variable): Uint8Array {
  const s = v.value;
  switch (v.encoding) {
    case 'utf8':
      return new TextEncoder().encode(s);
    case 'hex':
      return hexToBytes(s);
    case 'u8':
      return intToBytes(parseNumberLiteral(s), 1, false);
    case 'u16le':
      return intToBytes(parseNumberLiteral(s), 2, true);
    case 'u16be':
      return intToBytes(parseNumberLiteral(s), 2, false);
    case 'u32le':
      return intToBytes(parseNumberLiteral(s), 4, true);
    case 'u32be':
      return intToBytes(parseNumberLiteral(s), 4, false);
    default:
      return new TextEncoder().encode(s);
  }
}

/** 字节 -> 变量值（自动应答把捕获字节写回变量表时使用）。 */
export function bytesToVariableValue(bytes: Uint8Array, encoding: VariableEncoding): string {
  switch (encoding) {
    case 'utf8':
      return new TextDecoder().decode(bytes);
    case 'hex':
      return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
    case 'u8':
    case 'u16le':
    case 'u16be':
    case 'u32le':
    case 'u32be': {
      const le = encoding.endsWith('le');
      let n = 0n;
      for (let i = 0; i < bytes.length; i++) {
        const shift = 8n * BigInt(le ? i : bytes.length - 1 - i);
        n |= BigInt(bytes[i]) << shift;
      }
      return n.toString();
    }
    default:
      return new TextDecoder().decode(bytes);
  }
}

/** 生成供 \[var(#name)] 使用的字节字典；编码失败的变量跳过，由 UI 单独标红。 */
export function variableBytesMap(list: Variable[]): Record<string, Uint8Array> {
  const map: Record<string, Uint8Array> = {};
  for (const v of list) {
    try {
      const b = encodeVariable(v);
      if (b.length > MAX_VARIABLE_VALUE) continue;
      map[v.name] = b;
    } catch {
      // 非法值不进入发送路径；引用时会得到「变量未定义」的明确报错
    }
  }
  return map;
}

/**
 * 自动应答命中后把帧内捕获变量写入全局表。
 * - store=false：完全不写（保持旧规则行为）；
 * - readonly 变量跳过，避免自动应答覆盖手动设定的值；
 * - 值未变化时不产生新数组，避免每帧 setState 触发无谓重渲染。
 */
export function mergeCapturedVariables(
  list: Variable[],
  captured: Record<string, Uint8Array>,
  store: boolean,
  now = Date.now(),
): Variable[] {
  if (!store) return list;
  let next = list;
  for (const [name, bytes] of Object.entries(captured)) {
    if (!VAR_NAME_RE.test(name) || name.length > MAX_VARIABLE_NAME) continue;
    const exist = next.find((v) => v.name === name);
    if (exist?.readonly) continue;
    const encoding = exist?.encoding ?? 'utf8';
    let value: string;
    try {
      value = bytesToVariableValue(bytes, encoding).slice(0, MAX_VARIABLE_VALUE);
    } catch {
      continue;
    }
    if (exist) {
      if (exist.value === value) continue;
      next = next.map((v) => (v.id === exist.id ? { ...v, value, updatedAt: now } : v));
    } else {
      next = [...next, {
        id: makeVariableId(),
        name,
        value,
        encoding: 'utf8',
        readonly: false,
        persist: true,
        updatedAt: now,
      }];
    }
  }
  return next;
}

/**
 * 自动应答 JSON 规则：把路径取值（已经是字符串）写入全局变量表。
 * 与 mergeCapturedVariables 的区别是不做「按变量 encoding 反解字节」，
 * 因为 JSON 字段值本身就是文本，不该被当成 HEX 或整数重新解释。
 */
export function mergeJsonBindings(
  list: Variable[],
  values: Record<string, string>,
  now = Date.now(),
): Variable[] {
  let next = list;
  for (const [name, raw] of Object.entries(values)) {
    if (!VAR_NAME_RE.test(name) || name.length > MAX_VARIABLE_NAME) continue;
    const value = raw.slice(0, MAX_VARIABLE_VALUE);
    const exist = next.find((v) => v.name === name);
    if (exist?.readonly) continue;
    if (exist) {
      if (exist.value === value) continue;
      next = next.map((v) => (v.id === exist.id ? { ...v, value, updatedAt: now } : v));
    } else {
      next = [...next, {
        id: makeVariableId(), name, value, encoding: 'utf8',
        readonly: false, persist: true, updatedAt: now,
      }];
    }
  }
  return next;
}
