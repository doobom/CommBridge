import { describe, it, expect } from 'vitest';
import { parseSendInput, bufferToHex, tokenize } from './conversions';
import { computeChecksumByName } from './checksum';

describe('parseSendInput — ASCII mode', () => {
  it('plain text', () => {
    expect([...parseSendInput('ABC', 'ascii')]).toEqual([65, 66, 67]);
  });

  it('\\r \\n \\t escapes', () => {
    expect([...parseSendInput('A\\r\\nB\\t', 'ascii')]).toEqual([65, 13, 10, 66, 9]);
  });

  it('\\xHH hex escapes', () => {
    expect([...parseSendInput('\\x41\\x42', 'ascii')]).toEqual([65, 66]);
  });
});

describe('parseSendInput — HEX mode', () => {
  it('space separated', () => {
    expect([...parseSendInput('01 02 03', 'hex')]).toEqual([1, 2, 3]);
  });

  it('continuous', () => {
    expect([...parseSendInput('010203', 'hex')]).toEqual([1, 2, 3]);
  });

  it('mixed with \\x escapes', () => {
    expect([...parseSendInput('ab\\xCD', 'hex')]).toEqual([0xab, 0xcd]);
  });
});

describe('parseSendInput — dynamic checksum field \\[N:re(calc(start,end,ALGO))]\\', () => {
  it('hex mode: XOR over all preceding bytes, width 1, big-endian', () => {
    // 0x01 ^ 0x02 ^ 0x03 = 0x00
    const out = [...parseSendInput('010203\\[1:calc(0,-1,XOR)]', 'hex')];
    expect(out).toEqual([1, 2, 3, 0]);
  });

  it('ascii mode: CRC16_MODBUS little-endian (re) vs big-endian', () => {
    const prefix = new Uint8Array([1, 6, 1, 1, 0, 1]);
    const le = [...parseSendInput('\\x01\\x06\\x01\\x01\\x00\\x01\\[2:re(calc(0,-1,CRC16_MODBUS))]', 'ascii')];
    const be = [...parseSendInput('\\x01\\x06\\x01\\x01\\x00\\x01\\[2:calc(0,-1,CRC16_MODBUS)]', 'ascii')];

    expect(le.slice(0, 6)).toEqual([...prefix]);
    expect(be.slice(0, 6)).toEqual([...prefix]);
    expect(le.length).toBe(8);
    expect(be.length).toBe(8);

    const crc = computeChecksumByName('CRC16_MODBUS', prefix)!;
    // big-endian: 高字节在前
    expect(be[6]).toBe((crc >> 8) & 0xff);
    expect(be[7]).toBe(crc & 0xff);
    // re (little-endian): 低字节在前 —— 与 big-endian 末尾两字节应正好相反
    expect(le[6]).toBe(crc & 0xff);
    expect(le[7]).toBe((crc >> 8) & 0xff);
    expect(le[6]).toBe(be[7]);
    expect(le[7]).toBe(be[6]);
  });

  it('end index limits the computed range', () => {
    // 仅对前两字节 01 02 计算 CRC16（大端，2 字节）
    const out = [...parseSendInput('0102\\xaa\\[2:calc(0,1,CRC16)]', 'hex')];
    const crc = computeChecksumByName('CRC16', new Uint8Array([1, 2]))!;
    expect(out).toEqual([1, 2, 0xaa, (crc >> 8) & 0xff, crc & 0xff]);
  });

  it('supports arithmetic after calc, e.g. (calc(0,-1,xor)+0xFE)', () => {
    // XOR of [1,6,1,1,0,1] = 0x06 ; +0xFE = 0x104 ; width 1 (mask 0xFF) => 0x04
    const out = [...parseSendInput('\\x01\\x06\\x01\\x01\\x00\\x01\\[1:(calc(0,-1,xor)+0xFE)]', 'ascii')];
    expect(out).toEqual([1, 6, 1, 1, 0, 1, 0x04]);
  });

  it('masks the result to the configured width', () => {
    // CRC16_MODBUS of those 6 bytes is > 1 byte; width 1 keeps only the low byte
    const out = [...parseSendInput('\\x01\\x06\\x01\\x01\\x00\\x01\\[1:calc(0,-1,CRC16_MODBUS)]', 'ascii')];
    const crc = computeChecksumByName('CRC16_MODBUS', new Uint8Array([1, 6, 1, 1, 0, 1]))!;
    expect(out).toEqual([1, 6, 1, 1, 0, 1, crc & 0xff]);
  });

  it('throws when the field is missing its closing bracket', () => {
    expect(() => parseSendInput('0102\\[1:calc(0,-1,XOR)', 'hex')).toThrow();
  });

  it('round-trips through bufferToHex for inspection', () => {
    const out = parseSendInput('010203\\[1:calc(0,-1,XOR)]', 'hex');
    expect(bufferToHex(out, 1)).toBe('01 02 03 00');
  });
});

// 回归：用户在渲染期预览里敲到一半的字段，不应把 React 树击穿到 ErrorBoundary
describe('tokenize 宽容模式（崩溃回归）', () => {
  it('严格模式对未闭合字段仍然抛错，保证发送路径不会静默发明文', () => {
    expect(() => tokenize('AA\\[1:calc(0,-1,XOR)')).toThrow(/缺少结束符/);
    expect(() => parseSendInput('\\[', 'ascii')).toThrow();
  });

  it('宽容模式把未闭合片段当普通文本返回', () => {
    const tks = tokenize('AA\\[1:calc(', true);
    expect(tks.every((t) => t.type === 'literal')).toBe(true);
    expect(tks.map((t) => (t.type === 'literal' ? t.value : t.expr)).join('')).toBe('AA\\[1:calc(');
  });

  it('裸方括号 [] 与空输入不会抛错；未闭合字段仅宽容模式放行', () => {
    for (const s of ['[]', '[', ']', '', '\\[]']) {
      expect(() => tokenize(s)).not.toThrow();
      expect(() => tokenize(s, true)).not.toThrow();
    }
    expect(() => tokenize('\\[')).toThrow();
    expect(() => tokenize('\\[', true)).not.toThrow();
  });

  it('宽容模式不影响合法字段解析', () => {
    expect(tokenize('A\\[1:var(#v)]B', true)).toEqual([
      { type: 'literal', value: 'A' },
      { type: 'field', expr: '1:var(#v)' },
      { type: 'literal', value: 'B' },
    ]);
  });
});
