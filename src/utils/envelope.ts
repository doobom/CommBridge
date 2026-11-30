// 帧封装（自定义附加位）引擎
// 把「帧头段 + 正文 + 帧尾段」拼成最终发出的字节流。
// 纯函数，便于单测；counter 由调用方传入当前值并返回递增后的值，避免副作用。

import type { EnvelopePlan, EnvelopeSegment } from '../types';
import { computeChecksumByName } from './checksum';
import { parseAsciiWithEscapes, parseHexWithEscapes } from './conversions';

export interface EnvelopeContext {
  counter: number; // 本次发送使用的流水号
  now?: number; // 时间戳基准（毫秒），默认 Date.now()
}

export interface EnvelopeResult {
  bytes: Uint8Array;
  counter: number; // 本次消耗后的下一个流水号
  segments: { id: string; place: 'head' | 'tail'; hex: string; kind: EnvelopeSegment['kind'] }[];
}

const clampWidth = (n: unknown, fallback = 1): number => {
  const v = Math.floor(Number(n));
  return Number.isFinite(v) && v >= 1 && v <= 8 ? v : fallback;
};

/** 把整数按宽度与字节序转成字节（高位补零 / 超宽截断低字节） */
export function intToBytes(value: number, width: number, littleEndian: boolean): Uint8Array {
  const out = new Uint8Array(width);
  // 非法输入（NaN/Infinity，例如用户清空数值框）按 0 处理，避免 BigInt() 抛错中断发送
  if (!Number.isFinite(value)) return out;
  // 用 BigInt 支持 8 字节 / 毫秒时间戳，避免 JS number 位运算 32 位限制
  let v = BigInt(Math.trunc(value));
  if (v < 0n) v = 0n;
  const max = 1n << BigInt(8 * width);
  v %= max;
  for (let i = 0; i < width; i++) {
    const shift = BigInt(8 * (littleEndian ? i : width - 1 - i));
    out[i] = Number((v >> shift) & 0xffn);
  }
  return out;
}

function bytesToHex(buf: Uint8Array): string {
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
}

function parseLiteral(seg: EnvelopeSegment): Uint8Array {
  const t = seg.text ?? '';
  if (!t) return new Uint8Array(0);
  return seg.mode === 'hex' ? parseHexWithEscapes(t) : parseAsciiWithEscapes(t);
}

/**
 * 计算某个校验段的值。
 * scopeBytes = 本段之前已生成的全部字节；body = 原始正文。
 */
function calcSection(seg: EnvelopeSegment, scopeBytes: Uint8Array, body: Uint8Array): Uint8Array {
  const src = seg.lengthTarget === 'body' ? body : scopeBytes;
  const width = clampWidth(seg.width, 2);
  const start = Math.max(0, Math.floor(Number(seg.rangeStart ?? 0)) || 0);
  let end = Math.floor(Number(seg.rangeEnd ?? -1));
  if (!Number.isFinite(end) || end < 0 || end > src.length) end = src.length;
  const slice = src.slice(Math.min(start, src.length), Math.max(start, end));

  if (seg.kind === 'length') return intToBytes(slice.length, width, !!seg.littleEndian);

  const algo = seg.algo || 'crc16-modbus';
  const value = computeChecksumByName(algo, slice);
  if (value === null) throw new Error(`未知的校验算法：${algo}`);
  return intToBytes(value, width, !!seg.littleEndian);
}

/**
 * 生成最终帧。head 段依次拼接 → 正文 → tail 段依次拼接。
 * 校验段的计算范围为「本段之前已生成的全部字节」（或按 rangeStart/rangeEnd 截取），
 * 因此放在帧尾即可覆盖帧头 + 正文；放在帧头则只覆盖前面的帧头段。
 */
export function buildFrame(body: Uint8Array, plan: EnvelopePlan, ctx: EnvelopeContext): EnvelopeResult {
  const enabled = plan.segments.filter((s) => s.enabled);
  const heads = enabled.filter((s) => s.place === 'head');
  const tails = enabled.filter((s) => s.place === 'tail');

  const chunks: Uint8Array[] = [];
  const built: EnvelopeResult['segments'] = [];
  let counter = ctx.counter;
  const now = ctx.now ?? Date.now();

  const emit = (seg: EnvelopeSegment, part: Uint8Array) => {
    chunks.push(part);
    built.push({ id: seg.id, place: seg.place, hex: bytesToHex(part), kind: seg.kind });
  };

  const runSegment = (seg: EnvelopeSegment, scopeBytes: Uint8Array) => {
    switch (seg.kind) {
      case 'literal':
        emit(seg, parseLiteral(seg));
        break;
      case 'checksum':
      case 'length':
        emit(seg, calcSection(seg, scopeBytes, body));
        break;
      case 'counter': {
        const width = clampWidth(seg.width, 1);
        const step = Math.floor(Number(seg.counterStep ?? 1)) || 1;
        const start = Math.floor(Number(seg.counterStart ?? 0)) || 0;
        const max = Math.floor(Number(seg.counterMax ?? 0)) || 0;
        emit(seg, intToBytes(counter, width, !!seg.littleEndian));
        let next = counter + step;
        if (max > 0 && next > max) next = start;
        counter = next;
        break;
      }
      case 'timestamp': {
        const width = clampWidth(seg.width, 4);
        const t = seg.timeUnit === 's' ? Math.floor(now / 1000) : now;
        emit(seg, intToBytes(t, width, !!seg.littleEndian));
        break;
      }
    }
  };

  const concat = (list: Uint8Array[]): Uint8Array => {
    const total = list.reduce((s, a) => s + a.length, 0);
    const out = new Uint8Array(total);
    let off = 0;
    for (const a of list) {
      out.set(a, off);
      off += a.length;
    }
    return out;
  };

  // 帧头：每段基于之前已生成的字节
  for (const seg of heads) runSegment(seg, concat(chunks));

  // 正文
  chunks.push(body);
  built.push({ id: '__body', place: 'head', hex: bytesToHex(body), kind: 'literal' });

  // 帧尾：基于帧头 + 正文 + 已生成的帧尾段
  for (const seg of tails) runSegment(seg, concat(chunks));

  return { bytes: concat(chunks), counter, segments: built };
}

/** 供 UI 预览：不消耗流水号，返回最终帧与分段明细 */
export function previewFrame(body: Uint8Array, plan: EnvelopePlan, counter = 0, now?: number): EnvelopeResult {
  return buildFrame(body, plan, { counter, now });
}

export function defaultSegment(kind: EnvelopeSegment['kind'], place: 'head' | 'tail', id: string): EnvelopeSegment {
  const base: EnvelopeSegment = { id, kind, place, enabled: true };
  switch (kind) {
    case 'literal':
      return { ...base, text: place === 'head' ? '\\xAA\\x55' : '\\r\\n', mode: 'ascii', width: 1 };
    case 'checksum':
      return { ...base, algo: 'crc16-modbus', width: 2, littleEndian: true, rangeStart: 0, rangeEnd: -1, lengthTarget: 'all' };
    case 'length':
      return { ...base, width: 1, littleEndian: false, lengthTarget: 'body', rangeStart: 0, rangeEnd: -1 };
    case 'counter':
      return { ...base, width: 1, littleEndian: false, counterStart: 0, counterStep: 1, counterMax: 255 };
    case 'timestamp':
      return { ...base, width: 4, littleEndian: false, timeUnit: 's' };
  }
}

export const SEGMENT_LABEL: Record<EnvelopeSegment['kind'], string> = {
  literal: '固定字节',
  checksum: '校验',
  length: '长度',
  counter: '流水号',
  timestamp: '时间戳',
};
