/**
 * Base64 编解码小工具的纯函数层。
 *
 * 与 utils/base64.ts 的区别：后者只服务 IPC 二进制传输（严格标准 base64，无选项），
 * 不能被工具箱的 URL-safe / 去 padding / MIME 折行等需求污染。
 * 这里全部基于渲染端可用的 btoa / atob / TextEncoder / TextDecoder。
 */

export type Base64Variant = 'standard' | 'url';

export interface Base64CodecOptions {
  variant: Base64Variant;
  /** false = 输出去掉末尾 =；解码时自动补齐 */
  padding: boolean;
  /** 解码时忽略空白 / 换行 */
  ignoreWhitespace: boolean;
  /** 编码时每 76 字符插入 CRLF（MIME） */
  mimeWrap: boolean;
}

export const DEFAULT_BASE64_OPTIONS: Base64CodecOptions = {
  variant: 'standard',
  padding: true,
  ignoreWhitespace: true,
  mimeWrap: false,
};

const CHUNK = 0x8000;
const CRLF = String.fromCharCode(13, 10);

function opts(o: Partial<Base64CodecOptions>): Base64CodecOptions {
  return { ...DEFAULT_BASE64_OPTIONS, ...o };
}

/** 字节 -> Base64 文本 */
export function bytesToBase64Text(bytes: Uint8Array, o: Partial<Base64CodecOptions> = {}): string {
  const opt = opts(o);
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + CHUNK)) as number[]);
  }
  let s = btoa(binary);
  if (opt.variant === 'url') s = s.replace(/\+/g, '-').replace(/\//g, '_');
  if (!opt.padding) s = s.replace(/=+$/, '');
  if (opt.mimeWrap) s = s.match(/.{1,76}/g)?.join(CRLF) ?? s;
  return s;
}

/** Base64 文本 -> 字节；非法字符 / 长度问题明确抛错 */
export function base64TextToBytes(text: string, o: Partial<Base64CodecOptions> = {}): Uint8Array {
  const opt = opts(o);
  let s = opt.ignoreWhitespace ? text.replace(/\s+/g, '') : text;
  if (!s) return new Uint8Array(0);
  const allowed = opt.variant === 'url' ? /^[A-Za-z0-9_-]*={0,2}$/ : /^[A-Za-z0-9+/]*={0,2}$/;
  if (!allowed.test(s)) throw new Error('INVALID_BASE64');
  if (opt.variant === 'url') s = s.replace(/-/g, '+').replace(/_/g, '/');
  if (s.length % 4 !== 0) {
    if (opt.padding) throw new Error('INVALID_LENGTH');
    s = s.padEnd(Math.ceil(s.length / 4) * 4, '=');
  }
  let binary: string;
  try {
    binary = atob(s);
  } catch {
    throw new Error('INVALID_BASE64');
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/** UTF-8 文本 -> Base64 */
export function utf8ToBase64(text: string, o: Partial<Base64CodecOptions> = {}): string {
  return bytesToBase64Text(new TextEncoder().encode(text), o);
}

/** Base64 -> UTF-8 文本；非法 UTF-8 明确抛错（提示用户切到 HEX 输出） */
export function base64ToUtf8(text: string, o: Partial<Base64CodecOptions> = {}): string {
  const bytes = base64TextToBytes(text, o);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('INVALID_UTF8');
  }
}

/** HEX 文本 -> 字节；支持 0x 前缀、空格 / 逗号 / 分号 / 连字符分隔 */
export function hexTextToBytes(text: string): Uint8Array {
  const clean = text.replace(/0[xX]/g, '').replace(/[\s,;_-]/g, '');
  if (!clean) return new Uint8Array(0);
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) throw new Error('INVALID_HEX');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** 字节 -> 大写、空格分隔的 HEX 文本 */
export function bytesToHexText(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
}
