import { describe, expect, it } from 'vitest';
import { buildFrame, defaultSegment, intToBytes, previewFrame } from './envelope';
import { parseSendInput } from './conversions';
import { computeChecksumByName } from './checksum';
import type { EnvelopePlan, EnvelopeSegment } from '../types';

const seg = (id: string, patch: Partial<EnvelopeSegment>): EnvelopeSegment => ({
  ...defaultSegment('literal', 'tail', id),
  ...patch,
});

const plan = (segments: EnvelopeSegment[], enabled = true): EnvelopePlan => ({
  id: 'p1',
  name: 'test',
  enabled,
  scope: 'manual',
  counter: 0,
  segments,
});

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0').toUpperCase()).join(' ');

describe('intToBytes', () => {
  it('大端 / 小端输出与宽度截断', () => {
    expect(Array.from(intToBytes(0x1234, 2, false))).toEqual([0x12, 0x34]);
    expect(Array.from(intToBytes(0x1234, 2, true))).toEqual([0x34, 0x12]);
    expect(Array.from(intToBytes(0x1_0000_0000, 2, false))).toEqual([0x00, 0x00]);
  });

  it('支持 8 字节毫秒时间戳（超出 32 位）', () => {
    // 1700000000000 = 0x0000018BCFE56800
    expect(Array.from(intToBytes(1_700_000_000_000, 8, false))).toEqual([0x00, 0x00, 0x01, 0x8b, 0xcf, 0xe5, 0x68, 0x00]);
    expect(Array.from(intToBytes(0x1_0000_0000, 8, false))).toEqual([0, 0, 0, 1, 0, 0, 0, 0]); // 2^32
  });

  it('负数按 0 处理', () => {
    expect(Array.from(intToBytes(-5, 1, false))).toEqual([0]);
  });

  it('NaN / Infinity 等非法输入返回全零而不是抛错', () => {
    expect(Array.from(intToBytes(NaN, 2, false))).toEqual([0, 0]);
    expect(Array.from(intToBytes(Infinity, 2, true))).toEqual([0, 0]);
  });
});

describe('buildFrame', () => {
  const body = new Uint8Array([0x01, 0x03, 0x00, 0x00]);

  it('无附加段时原样返回正文', () => {
    const r = buildFrame(body, plan([]), { counter: 0 });
    expect(hex(r.bytes)).toBe('01 03 00 00');
  });

  it('帧头固定字节 + 帧尾自定义字符串', () => {
    const r = buildFrame(
      body,
      plan([
        seg('h', { kind: 'literal', place: 'head', text: '\\xAA\\x55', mode: 'ascii' }),
        seg('t', { kind: 'literal', place: 'tail', text: '\\r\\n', mode: 'ascii' }),
      ]),
      { counter: 0 }
    );
    expect(hex(r.bytes)).toBe('AA 55 01 03 00 00 0D 0A');
    expect(r.segments.length).toBe(3); // 帧头 + 正文 + 帧尾，逐段明细
  });

  it('HEX 模式的固定字节', () => {
    const r = buildFrame(body, plan([seg('h', { kind: 'literal', place: 'head', text: 'A5 5A', mode: 'hex' })]), { counter: 0 });
    expect(hex(r.bytes)).toBe('A5 5A 01 03 00 00');
  });

  it('帧尾 CRC16-MODBUS 覆盖帧头 + 正文，小端输出', () => {
    const head = new Uint8Array([0xAA, 0x55]);
    const r = buildFrame(
      body,
      plan([
        seg('h', { kind: 'literal', place: 'head', text: '\\xAA\\x55', mode: 'ascii' }),
        seg('c', { kind: 'checksum', place: 'tail', algo: 'crc16-modbus', width: 2, littleEndian: true }),
      ]),
      { counter: 0 }
    );
    const scope = new Uint8Array([...head, ...body]);
    const crc = computeChecksumByName('crc16-modbus', scope)!;
    expect(Array.from(r.bytes.slice(-2))).toEqual([crc & 0xff, (crc >> 8) & 0xff]);
    expect(Array.from(r.bytes.slice(0, 2))).toEqual([0xaa, 0x55]);
  });

  it('与发送框动态校验等价：纯正文 + crc16-modbus 小端', () => {
    const raw = parseSendInput('\\x01\\x03\\x00\\x00\\[2:re(calc(0,-1,CRC16_MODBUS))]', 'ascii');
    const r = buildFrame(body, plan([seg('c', { kind: 'checksum', place: 'tail', algo: 'crc16-modbus', width: 2, littleEndian: true })]), { counter: 0 });
    expect(hex(r.bytes)).toBe(hex(raw));
  });

  it('校验计算区间可用 rangeStart / rangeEnd 限定', () => {
    const r = buildFrame(
      body,
      plan([seg('c', { kind: 'checksum', place: 'tail', algo: 'xor', width: 1, rangeStart: 1, rangeEnd: 3 })]),
      { counter: 0 }
    );
    expect(r.bytes[r.bytes.length - 1]).toBe(0x03 ^ 0x00);
  });

  it('长度段：body 只统计正文，all 统计帧头 + 正文', () => {
    const bodyOnly = buildFrame(body, plan([seg('l', { kind: 'length', place: 'head', width: 1, lengthTarget: 'body' })]), { counter: 0 });
    expect(bodyOnly.bytes[0]).toBe(4);

    const withHead = buildFrame(
      body,
      plan([
        seg('h', { kind: 'literal', place: 'head', text: '\\xAA', mode: 'ascii' }),
        seg('l', { kind: 'length', place: 'tail', width: 1, lengthTarget: 'all' }),
      ]),
      { counter: 0 }
    );
    expect(withHead.bytes[withHead.bytes.length - 1]).toBe(5); // AA + 4 字节正文
  });

  it('流水号按步长递增并回绕', () => {
    const p = plan([seg('n', { kind: 'counter', place: 'head', width: 1, counterStart: 0, counterStep: 1, counterMax: 2 })]);
    const r1 = buildFrame(body, p, { counter: 0 });
    const r2 = buildFrame(body, p, { counter: r1.counter });
    const r3 = buildFrame(body, p, { counter: r2.counter });
    expect([r1.bytes[0], r2.bytes[0], r3.bytes[0]]).toEqual([0, 1, 2]);
    expect(r3.counter).toBe(0); // 超过 max 回到 start
  });

  it('时间戳段使用固定 now 可复现', () => {
    const r = buildFrame(body, plan([seg('t', { kind: 'timestamp', place: 'head', width: 4, timeUnit: 's', littleEndian: false })]), { counter: 0, now: 1_700_000_000_000 });
    expect(Array.from(r.bytes.slice(0, 4))).toEqual([0x65, 0x53, 0xf1, 0x00]); // 1700000000 = 0x6553F100
  });

  it('禁用的段不参与拼接', () => {
    const r = buildFrame(body, plan([seg('x', { enabled: false, text: '\\xFF' })]), { counter: 0 });
    expect(hex(r.bytes)).toBe('01 03 00 00');
  });

  it('previewFrame 不改动原 plan 的 counter', () => {
    const p = plan([seg('n', { kind: 'counter', place: 'head', width: 1 })]);
    p.counter = 7;
    previewFrame(body, p, 7);
    expect(p.counter).toBe(7);
  });

  it('正文内的动态校验与帧封装可叠加（各自独立计算）', () => {
    const raw = parseSendInput('\\x01\\x03\\[1:calc(0,-1,xor)]', 'ascii');
    const r = buildFrame(raw, plan([seg('c', { kind: 'checksum', place: 'tail', algo: 'crc16-modbus', width: 2, littleEndian: true })]), { counter: 0 });
    expect(r.bytes.length).toBe(raw.length + 2);
    const crc = computeChecksumByName('crc16-modbus', raw)!;
    expect(Array.from(r.bytes.slice(-2))).toEqual([crc & 0xff, (crc >> 8) & 0xff]);
  });
});
