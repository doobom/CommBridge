/**
 * HTTP 响应体剥离 + JSON 解析（纯函数层）。
 *
 * TCP / UDP 会话收到的常常是一整段 HTTP 响应：
 *   HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{"code":0,...}
 * 数据视图只需要 body 里的 JSON；自动应答也需要按 JSON 字段匹配 / 取值。
 *
 * 字节索引与字符串索引必须一一对应，因此定位分隔符时用 latin1 风格逐字节拼串，
 * 不能先按 UTF-8 解码（多字节字符会让 subarray 的偏移错位）。
 *
 * 本轮支持：Content-Length 判定完整性、纯 JSON body、常见 charset、chunked 明确报错。
 * P2 再补 chunked / gzip 解码。
 */

import type { JsonBinding } from '../types';

export interface HttpMessageInfo {
  isHttp: boolean;
  statusLine: string;
  headers: Record<string, string>;
  bodyBytes: Uint8Array;
  bodyText: string;
  /** body 是否到齐：有 Content-Length 时按长度判定；无长度则视为到齐 */
  complete: boolean;
  contentLength?: number;
  charset: string;
  /** 明确的不支持原因（由 UI 翻译成中文提示） */
  warning?: 'HEADERS_INCOMPLETE' | 'BODY_INCOMPLETE' | 'CHUNKED_UNSUPPORTED' | 'ENCODING_UNSUPPORTED';
}

export const MAX_JSON_TEXT = 1024 * 1024;

function bytesToLatin1(bytes: Uint8Array): string {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    s += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)) as number[]);
  }
  return s;
}

function decodeBody(bytes: Uint8Array, charset: string): string {
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

/** 剥离 HTTP 状态行与响应头，返回 body 字节 / 文本 / 完整性标记。 */
export function splitHttpMessage(bytes: Uint8Array): HttpMessageInfo {
  const raw = bytesToLatin1(bytes);
  const looksHttp = /^HTTP\/\d(?:\.\d)?\s/i.test(raw);
  let sepIdx = raw.indexOf('\r\n\r\n');
  let sepLen = 4;
  if (sepIdx < 0) {
    sepIdx = raw.indexOf('\n\n');
    sepLen = 2;
  }

  const plain = (warning?: HttpMessageInfo['warning']): HttpMessageInfo => ({
    isHttp: false, statusLine: '', headers: {}, bodyBytes: bytes,
    bodyText: decodeBody(bytes, 'utf-8'), complete: true, charset: 'utf-8', warning,
  });

  if (!looksHttp) return plain();
  if (sepIdx < 0) {
    return {
      isHttp: true, statusLine: '', headers: {}, bodyBytes: new Uint8Array(0),
      bodyText: '', complete: false, charset: 'utf-8', warning: 'HEADERS_INCOMPLETE',
    };
  }

  const headStr = raw.slice(0, sepIdx);
  const lines = headStr.split(/\r?\n/);
  const statusLine = lines[0] || '';
  const headers: Record<string, string> = {};
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    const c = line.indexOf(':');
    if (c > 0) headers[line.slice(0, c).trim().toLowerCase()] = line.slice(c + 1).trim();
  }

  const bodyBytes = bytes.subarray(sepIdx + sepLen);
  const ct = headers['content-type'] || '';
  const cm = /charset\s*=\s*["']?([\w-]+)/i.exec(ct);
  const charset = cm ? cm[1] : 'utf-8';
  const clRaw = headers['content-length'];
  const contentLength = clRaw && /^\d+$/.test(clRaw) ? Number(clRaw) : undefined;
  const te = (headers['transfer-encoding'] || '').toLowerCase();
  const ce = (headers['content-encoding'] || '').toLowerCase();

  let warning: HttpMessageInfo['warning'];
  let complete = true;
  if (te.includes('chunked')) {
    warning = 'CHUNKED_UNSUPPORTED';
    complete = false;
  } else if (ce && ce !== 'identity') {
    warning = 'ENCODING_UNSUPPORTED';
    complete = false;
  } else if (contentLength !== undefined && bodyBytes.length < contentLength) {
    warning = 'BODY_INCOMPLETE';
    complete = false;
  }

  return {
    isHttp: true, statusLine, headers, bodyBytes,
    bodyText: decodeBody(bodyBytes, charset), complete, contentLength, charset, warning,
  };
}

/**
 * 从可能夹杂前后杂文本的内容里截出第一个完整的 JSON 对象 / 数组。
 * 手写括号配对并跳过字符串字面量里的括号，避免把 "}" 当成结束。
 */
export function extractJsonSpan(text: string): string | null {
  let start = -1;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{' || text[i] === '[') { start = i; break; }
  }
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

export interface JsonParseResult {
  ok: boolean;
  value?: unknown;
  /** 是否从杂文本里截取后才解析成功 */
  extracted?: boolean;
  error?: 'EMPTY' | 'TOO_LARGE' | 'INVALID_JSON';
}

/** 解析文本为 JSON：先整段，失败再尝试截取首个完整 JSON 片段。 */
export function parseJsonText(text: string): JsonParseResult {
  const s = text.replace(/^\uFEFF/, '').trim();
  if (!s) return { ok: false, error: 'EMPTY' };
  if (s.length > MAX_JSON_TEXT) return { ok: false, error: 'TOO_LARGE' };
  try {
    return { ok: true, value: JSON.parse(s) };
  } catch {
    const span = extractJsonSpan(s);
    if (!span) return { ok: false, error: 'INVALID_JSON' };
    try {
      return { ok: true, value: JSON.parse(span), extracted: true };
    } catch {
      return { ok: false, error: 'INVALID_JSON' };
    }
  }
}

/** 一步到位：字节 -> HTTP body -> JSON。传入已由调用方决定是否剥离 HTTP 头。 */
export function parseJsonFromBytes(bytes: Uint8Array, stripHttp: boolean): {
  http: HttpMessageInfo;
  json: JsonParseResult;
} {
  const http = stripHttp ? splitHttpMessage(bytes) : {
    isHttp: false, statusLine: '', headers: {}, bodyBytes: bytes,
    bodyText: decodeBody(bytes, 'utf-8'), complete: true, charset: 'utf-8',
  } as HttpMessageInfo;
  return { http, json: parseJsonText(http.bodyText) };
}

/** 点路径取值：$.data.items[0].id / data.token / $[0].name */
export function jsonPath(root: unknown, path: string): { found: boolean; value?: unknown } {
  const p = path.trim();
  if (!p) return { found: false };
  const norm = p.replace(/^\$/, '').replace(/^\./, '');
  if (!norm) return { found: true, value: root };
  let cur: any = root;
  const re = /([^.\[\]]+)|\[(\d+)\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(norm))) {
    const key: string | number = m[1] !== undefined ? m[1] : Number(m[2]);
    if (cur === null || cur === undefined || typeof cur !== 'object') return { found: false };
    if (!(key in cur)) return { found: false };
    cur = cur[key];
  }
  return { found: true, value: cur };
}

/** 把 JSON 值转成可写入变量 / 可比较的字符串 */
export function jsonValueToString(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try { return JSON.stringify(value); } catch { return String(value); }
}

/** 条件判定：expect 为空 = 路径存在即命中；支持 != 前缀表示不等 */
export function jsonCondition(found: boolean, value: unknown, expect: string): boolean {
  if (!found) return false;
  const e = expect.trim();
  if (!e) return true;
  const actual = jsonValueToString(value);
  if (e.startsWith('!=')) return actual !== e.slice(2).trim();
  return actual === e;
}

export interface JsonRuleResult {
  matched: boolean;
  /** varName -> 字符串值（写入全局变量表） */
  values: Record<string, string>;
  /** varName -> utf8 字节（本次回复可直接用 \[var(#name)] 引用） */
  vars: Record<string, Uint8Array>;
  reason?: 'INCOMPLETE' | 'INVALID_JSON' | 'NO_MATCH';
}

/**
 * 自动应答的 JSON 规则判定：剥离 HTTP 头 -> 解析 body -> 按路径条件匹配 -> 取值绑定。
 * 与字节模式规则不同，它不要求「整帧精确消耗」，只看 JSON 字段。
 */
export function evalJsonRule(
  bytes: Uint8Array,
  opts: {
    stripHttp: boolean;
    waitComplete: boolean;
    path: string;
    expect: string;
    bindings: JsonBinding[];
  },
): JsonRuleResult {
  const miss = (reason: JsonRuleResult['reason']): JsonRuleResult => ({
    matched: false, values: {}, vars: {}, reason,
  });
  const { http, json } = parseJsonFromBytes(bytes, opts.stripHttp);
  if (opts.waitComplete && opts.stripHttp && http.isHttp && !http.complete) return miss('INCOMPLETE');
  if (!json.ok) return miss('INVALID_JSON');
  const cond = jsonPath(json.value, opts.path);
  if (!jsonCondition(cond.found, cond.value, opts.expect)) return miss('NO_MATCH');

  const values: Record<string, string> = {};
  const vars: Record<string, Uint8Array> = {};
  const encoder = new TextEncoder();
  for (const b of opts.bindings) {
    if (!b.path || !b.varName) continue;
    const r = jsonPath(json.value, b.path);
    if (!r.found) continue;
    const s = jsonValueToString(r.value);
    values[b.varName] = s;
    vars[b.varName] = encoder.encode(s);
  }
  return { matched: true, values, vars };
}

/** 列出可复制的字段路径，便于数据视图展示与「复制路径」按钮 */
export function collectJsonPaths(root: unknown, prefix = '$', max = 200): string[] {
  const out: string[] = [prefix];
  const walk = (v: unknown, p: string) => {
    if (out.length >= max) return;
    if (v === null || typeof v !== 'object') return;
    if (Array.isArray(v)) {
      v.forEach((item, i) => {
        const np = `${p}[${i}]`;
        out.push(np);
        walk(item, np);
      });
    } else {
      for (const [k, item] of Object.entries(v as Record<string, unknown>)) {
        // jsonPath 只支持标识符 key，含特殊字符的键不生成路径，避免复制出无法使用的表达式
        if (!/^[A-Za-z_]\w*$/.test(k)) continue;
        const np = `${p}.${k}`;
        out.push(np);
        walk(item, np);
      }
    }
  };
  walk(root, prefix);
  return out.slice(0, max);
}
