import { describe, it, expect } from 'vitest';
import { compileMatchPattern, matchPattern, buildReply, probeBuffer } from './pattern';
import { computeChecksumByName } from './checksum';

// 用户给出的示例模式
const MATCH = '\\[1:#addr]\\x06\\[2:#ram]\\[2:#data]\\[2:re(calc(0,-1,CRC16_MODBUS))]';
const REPLY = '\\[1:gets(#addr)]\\x03\\[2:gets(#ram)]\\[2:gets(#data)]\\[2:re(calc(0,-1,CRC16_MODBUS))]';

/** 构造一帧：addr, 0x06, ram(2), data(2), CRC16_MODBUS 小端 */
function frame(addr: number, ram: number, data: number, fn = 0x06): Uint8Array {
  const head = Uint8Array.from([
    addr,
    fn,
    (ram >> 8) & 0xff,
    ram & 0xff,
    (data >> 8) & 0xff,
    data & 0xff,
  ]);
  const crc = computeChecksumByName('CRC16_MODBUS', head)!;
  return Uint8Array.from([...head, crc & 0xff, (crc >> 8) & 0xff]);
}

describe('自动应答模式引擎 — 接收匹配', () => {
  it('匹配示例报文并捕获 addr / ram / data 变量', () => {
    const data = frame(0x01, 0x0001, 0x0002);
    const result = matchPattern(compileMatchPattern(MATCH, 'ascii'), data);

    expect(result.matched).toBe(true);
    expect([...result.vars.addr]).toEqual([0x01]);
    expect([...result.vars.ram]).toEqual([0x00, 0x01]);
    expect([...result.vars.data]).toEqual([0x00, 0x02]);
    expect(result.consumed).toBe(8);
  });

  it('CRC 不正确时判定不匹配', () => {
    const data = frame(0x01, 0x0001, 0x0002);
    data[7] ^= 0xff; // 破坏 CRC 低字节
    const result = matchPattern(compileMatchPattern(MATCH, 'ascii'), data);
    expect(result.matched).toBe(false);
    expect(result.reason).toMatch(/校验|长度/);
  });

  it('功能码不符时判定不匹配', () => {
    const data = frame(0x01, 0x0001, 0x0002, 0x03); // 应为 0x06
    const result = matchPattern(compileMatchPattern(MATCH, 'ascii'), data);
    expect(result.matched).toBe(false);
    expect(result.reason).toMatch(/字面量/);
  });

  it('整帧精确匹配：尾部多余字节导致不匹配', () => {
    const data = frame(0x01, 0x0001, 0x0002);
    const withExtra = Uint8Array.from([...data, 0x00]);
    expect(matchPattern(compileMatchPattern(MATCH, 'ascii'), withExtra).matched).toBe(false);
  });

  it('\\[N] 通配字段跳过字节且不捕获', () => {
    const tokens = compileMatchPattern('\\[1:#a]\\[2]\\[1:#b]', 'ascii');
    const result = matchPattern(tokens, Uint8Array.from([0x11, 0xaa, 0xbb, 0x22]));
    expect(result.matched).toBe(true);
    expect([...result.vars.a]).toEqual([0x11]);
    expect([...result.vars.b]).toEqual([0x22]);
    expect(result.vars).not.toHaveProperty('0');
  });

  it('HEX 模式模式串同样可用', () => {
    const tokens = compileMatchPattern('01 06 \\[1:#hi] \\[1:#lo] \\[1]', 'hex');
    const result = matchPattern(tokens, Uint8Array.from([0x01, 0x06, 0xa1, 0xb2, 0xcc]));
    expect(result.matched).toBe(true);
    expect([...result.vars.hi]).toEqual([0xa1]);
    expect([...result.vars.lo]).toEqual([0xb2]);
  });

  it('非法字段在编译期抛错', () => {
    expect(() => compileMatchPattern('\\[1:foo(#x)]', 'ascii')).toThrow(/不支持的字段/);
  });
});

describe('自动应答模式引擎 — 流式缓冲探针', () => {
  it('前缀匹配：帧后还有下一帧时仍能命中当前帧', () => {
    const one = frame(0x01, 0x0001, 0x0002);
    const two = frame(0x02, 0x0003, 0x0004);
    const both = Uint8Array.from([...one, ...two]);
    const r = matchPattern(compileMatchPattern(MATCH, 'ascii'), both, true);
    expect(r.matched).toBe(true);
    expect(r.consumed).toBe(8);
    expect([...r.vars.addr]).toEqual([0x01]);
  });

  it('整帧模式默认拒绝尾部多余字节', () => {
    const one = frame(0x01, 0x0001, 0x0002);
    const both = Uint8Array.from([...one, 0x99]);
    expect(matchPattern(compileMatchPattern(MATCH, 'ascii'), both).matched).toBe(false);
  });

  it('数据未到齐时标记 hasPending，等待后续字节', () => {
    const one = frame(0x01, 0x0001, 0x0002);
    const partial = one.subarray(0, 5);
    const probe = probeBuffer(compileMatchPattern(MATCH, 'ascii'), partial);
    expect(probe.match).toBeNull();
    expect(probe.hasPending).toBe(true);
  });

  it('跳过前导噪声后命中帧，并给出 offset', () => {
    const one = frame(0x07, 0x0009, 0x000a);
    const noisy = Uint8Array.from([0x00, 0xff, ...one]);
    const probe = probeBuffer(compileMatchPattern(MATCH, 'ascii'), noisy);
    expect(probe.match).not.toBeNull();
    expect(probe.match!.offset).toBe(2);
    expect(probe.match!.consumed).toBe(8);
    expect([...probe.match!.vars.addr]).toEqual([0x07]);
  });

  it('内容明确不符且无待定位置时返回未命中', () => {
    const bad = Uint8Array.from([0x01, 0x05, 0x00, 0x01, 0x00, 0x02, 0x00, 0x00]);
    const probe = probeBuffer(compileMatchPattern(MATCH, 'ascii'), bad);
    expect(probe.match).toBeNull();
    expect(probe.hasPending).toBe(false);
  });
});

describe('自动应答模式引擎 — 回复构造', () => {
  it('按示例回填变量并重算 CRC，得到正确回复帧', () => {
    const received = frame(0x01, 0x0001, 0x0002);
    const matched = matchPattern(compileMatchPattern(MATCH, 'ascii'), received);
    expect(matched.matched).toBe(true);

    const reply = buildReply(REPLY, 'ascii', matched.vars);
    const head = Uint8Array.from([0x01, 0x03, 0x00, 0x01, 0x00, 0x02]);
    const crc = computeChecksumByName('CRC16_MODBUS', head)!;
    expect([...reply]).toEqual([...head, crc & 0xff, (crc >> 8) & 0xff]);
  });

  it('未捕获变量时抛出明确错误', () => {
    expect(() => buildReply('\\[1:gets(#nope)]', 'ascii', {})).toThrow(/未捕获的变量 #nope/);
  });

  it('变量宽度与字段宽度不符时抛错', () => {
    const vars = { addr: Uint8Array.from([0x01, 0x02]) }; // 2 字节，但字段声明 1 字节
    expect(() => buildReply('\\[1:gets(#addr)]', 'ascii', vars)).toThrow(/宽度 1 不符/);
  });

  it('re(gets(#name)) 按小端回填', () => {
    const vars = { w: Uint8Array.from([0x12, 0x34]) };
    expect([...buildReply('\\[2:re(gets(#w))]', 'ascii', vars)]).toEqual([0x34, 0x12]);
  });
});
