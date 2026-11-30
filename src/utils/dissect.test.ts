import { describe, expect, it } from 'vitest';
import { DISSECT_PRESETS, dissect, parseFieldDefs, presetText } from './dissect';

const frame = new Uint8Array([0x01, 0x03, 0x12, 0x34, 0x00, 0x02, 0x41, 0x42, 0xAA, 0xBB]);

describe('轻量协议字段解析', () => {
  it('解析字段定义并跳过注释 / 空行 / 非法行', () => {
    const r = parseFieldDefs('# comment\naddr,0,1,uint,big,16\n\nbad,xx,1\nnope,0,99,uint\nok,1,1,hex');
    expect(r.fields.map((f) => f.name)).toEqual(['addr', 'ok']);
    expect(r.skipped).toBe(2);
  });

  it('uint 支持大端 / 小端与 10 / 16 进制', () => {
    const big = dissect(frame, parseFieldDefs('v,2,2,uint,big,10').fields)[0];
    const little = dissect(frame, parseFieldDefs('v,2,2,uint,little,16').fields)[0];
    expect(big.value).toBe(String(0x1234));
    expect(little.value).toBe('0x3412');
    expect(big.rawHex).toBe('12 34');
  });

  it('int 处理负数补码', () => {
    const f = new Uint8Array([0xFF, 0xFE]);
    expect(dissect(f, parseFieldDefs('v,0,2,int,big,10').fields)[0].value).toBe('-2');
  });

  it('负数偏移从帧尾倒数', () => {
    const r = dissect(frame, parseFieldDefs('crc,-2,2,hex,big,16').fields)[0];
    expect(r.offset).toBe(8);
    expect(r.rawHex).toBe('AA BB');
  });

  it('越界字段给出 OOR 而不是抛异常', () => {
    const r = dissect(frame, parseFieldDefs('v,9,4,uint,big,10').fields)[0];
    expect(r.error).toBe('OOR');
  });

  it('ascii / bits / hex 三种视图', () => {
    expect(dissect(frame, parseFieldDefs('s,6,2,ascii').fields)[0].value).toBe('AB');
    expect(dissect(frame, parseFieldDefs('b,0,1,bits').fields)[0].value).toBe('00000001');
    expect(dissect(frame, parseFieldDefs('h,0,2,hex').fields)[0].value).toBe('01 03');
  });

  it('每个预置模板都能解析出有效字段', () => {
    for (const p of DISSECT_PRESETS) {
      const r = parseFieldDefs(presetText(p.id));
      expect(r.fields.length).toBeGreaterThan(0);
      expect(r.skipped).toBe(0);
      expect(dissect(frame, r.fields).length).toBe(r.fields.length);
    }
  });
});
