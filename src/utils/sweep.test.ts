import { describe, expect, it } from 'vitest';
import {
  findVarName,
  hexValue,
  insertVariableAt,
  makeVarToken,
  parseVarExpr,
  previewSweep,
  renderSweepFrame,
  safeFindVarName,
  sweepValues,
  templateByteSlots,
} from './sweep';
import { parseSendInput } from './conversions';

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(' ');

// 用户给出的真实报文：第 2 个字节 0x04 为变量，末尾 1 字节 XOR 校验（从第 1 字节起）
const USER_FRAME = '\\x9A\\x04\\x01\\x00\\x0A\\xdd\\[1:calc(1,-1,XOR)]';
const WITH_VAR = '\\x9A\\[1:var(#addr)]\\x01\\x00\\x0A\\xdd\\[1:calc(1,-1,XOR)]';

describe('变量字段语法', () => {
  it('解析大端 / 小端变量字段', () => {
    expect(parseVarExpr('1:var(#addr)')).toEqual({ width: 1, littleEndian: false, name: 'addr' });
    expect(parseVarExpr('2:re(var(#addr))')).toEqual({ width: 2, littleEndian: true, name: 'addr' });
    expect(parseVarExpr('1:calc(0,-1,XOR)')).toBeNull();
  });

  it('makeVarToken / parseVarExpr 可往返', () => {
    const be = makeVarToken('addr', 1, false);
    const le = makeVarToken('addr', 2, true);
    expect(be).toBe('\\[1:var(#addr)]');
    expect(le).toBe('\\[2:re(var(#addr))]');
    expect(parseVarExpr(be.slice(2, -1))?.littleEndian).toBe(false);
    expect(parseVarExpr(le.slice(2, -1))?.littleEndian).toBe(true);
  });

  it('findVarName 能找到模板变量名', () => {
    expect(findVarName(WITH_VAR)).toBe('addr');
    expect(findVarName(USER_FRAME)).toBeNull();
  });
});

describe('renderSweepFrame：变量替换后重算校验', () => {
  it('用户示例：不同变量值产生不同且正确的 XOR 校验', () => {
    const f4 = renderSweepFrame(WITH_VAR, 'ascii', 0x04, 'addr');
    const f5 = renderSweepFrame(WITH_VAR, 'ascii', 0x05, 'addr');
    expect(hex(f4)).toBe('9a 04 01 00 0a dd d2');
    expect(hex(f5)).toBe('9a 05 01 00 0a dd d3');
    // 校验字节 = 第 1..5 字节 XOR（calc(1,-1,XOR)）
    for (const f of [f4, f5]) {
      const x = Array.from(f.slice(1, 6)).reduce((a, b) => a ^ b, 0);
      expect(f[6]).toBe(x);
    }
  });

  it('与原始报文（变量=0x04）逐字节一致', () => {
    const original = parseSendInput(USER_FRAME, 'ascii');
    const swept = renderSweepFrame(WITH_VAR, 'ascii', 0x04, 'addr');
    expect(hex(swept)).toBe(hex(original));
  });

  it('多字节小端变量', () => {
    const tpl = '\\xAA\\[2:re(var(#n))]\\xBB';
    expect(hex(renderSweepFrame(tpl, 'ascii', 0x1234, 'n'))).toBe('aa 34 12 bb');
  });

  it('缺少变量字段 / 变量名不一致时报错', () => {
    expect(() => renderSweepFrame(USER_FRAME, 'ascii', 4)).toThrow(/缺少变量字段/);
    expect(() => renderSweepFrame(WITH_VAR, 'ascii', 4, 'other')).toThrow(/不一致/);
  });
});

describe('insertVariableAt：点选字节自动改写模板', () => {
  it('把用户示例的第 2 个字节改成占位符，结果与原报文等价', () => {
    const tpl = insertVariableAt(USER_FRAME, 'ascii', 1, 1, 'addr');
    // 字面字节会统一重写为 \xHH（大小写可能变化），语义以变量字段位置为准
    expect(tpl.toLowerCase()).toBe(WITH_VAR.toLowerCase());
    expect(hex(renderSweepFrame(tpl, 'ascii', 0x04, 'addr'))).toBe(hex(parseSendInput(USER_FRAME, 'ascii')));
  });

  it('HEX 模式纯十六进制写法也能改写', () => {
    const tpl = insertVariableAt('9A 04 01 00 0A DD', 'hex', 1, 1, 'addr');
    expect(hex(renderSweepFrame(tpl, 'hex', 0x04, 'addr'))).toBe('9a 04 01 00 0a dd');
  });

  it('宽度 2 可跨越两个字节，越界与跨字段会报错', () => {
    const tpl = insertVariableAt('9A 04 01 00 0A DD', 'hex', 1, 2, 'addr');
    expect(hex(renderSweepFrame(tpl, 'hex', 0x1234, 'addr'))).toBe('9a 12 34 00 0a dd');
    expect(() => insertVariableAt('9A 04', 'hex', 9, 1, 'addr')).toThrow(/超出报文范围/);
    expect(() => insertVariableAt(USER_FRAME, 'ascii', 5, 2, 'addr')).toThrow(/不足|超出/);
  });

  it('重复插入会替换已有变量字段，不产生两个变量', () => {
    const once = insertVariableAt(USER_FRAME, 'ascii', 1, 1, 'addr');
    const twice = insertVariableAt(once, 'ascii', 1, 1, 'addr');
    expect(twice).toBe(once);
  });
});

describe('sweepValues / previewSweep', () => {
  it('含起始与最大值', () => {
    expect(sweepValues(4, 10, 1)).toEqual([4, 5, 6, 7, 8, 9, 10]);
    expect(sweepValues(4, 10, 3)).toEqual([4, 7, 10]);
    expect(sweepValues(4, 9, 4)).toEqual([4, 8]);
  });

  it('非法参数报错', () => {
    expect(() => sweepValues(10, 4, 1)).toThrow(/不能小于/);
    expect(() => sweepValues(0, 10, 0)).not.toThrow(); // 0 归一为 1
    expect(() => sweepValues(0, 10, -1)).toThrow(/大于 0/);
  });

  it('previewSweep 返回总数与前几帧', () => {
    const r = previewSweep(WITH_VAR, 'ascii', 4, 10, 1, 'addr', 3);
    expect(r.error).toBe('');
    expect(r.total).toBe(7);
    expect(r.frames).toHaveLength(3);
    expect(hex(r.frames[0])).toBe('9a 04 01 00 0a dd d2');
  });

  it('hexValue 格式化', () => {
    expect(hexValue(0x0a)).toBe('0x0A');
    expect(hexValue(NaN)).toBe('0x00');
  });

  describe('templateByteSlots（点选字节预览）', () => {
    it('原始报文的每个字节都可点选，校验字段不占槽位', () => {
      const slots = templateByteSlots(USER_FRAME, 'ascii');
      expect(slots).toHaveLength(6);
      expect(slots.map((s) => s.offset)).toEqual([0, 1, 2, 3, 4, 5]);
      expect(slots.map((s) => s.byte)).toEqual([0x9a, 0x04, 0x01, 0x00, 0x0a, 0xdd]);
    });

    it('已有变量字段时槽位数与 insertVariableAt 的偏移一致', () => {
      const slots = templateByteSlots(WITH_VAR, 'ascii');
      expect(slots).toHaveLength(6);
      expect(slots[1].byte).toBeNull();
      expect(slots[1].varWidth).toBe(1);
      // 用槽位 1 作为偏移再改写一次，结果仍是合法模板
      const text = insertVariableAt(WITH_VAR, 'ascii', slots[1].offset, 1, 'addr');
      expect(hex(renderSweepFrame(text, 'ascii', 0x04, 'addr'))).toBe('9a 04 01 00 0a dd d2');
    });

    it('多字节变量字段占 N 个槽位', () => {
      const text = '\\x9A\\[2:var(#addr)]\\x01';
      const slots = templateByteSlots(text, 'ascii');
      expect(slots).toHaveLength(4);
      expect(slots.map((s) => s.varWidth)).toEqual([undefined, 2, 2, undefined]);
      expect(slots.map((s) => s.offset)).toEqual([0, 1, 2, 3]);
    });
  });
});

// 回归：扫描抽屉在渲染期探测模板变量名，任何半成品输入都必须收敛为 null
describe('渲染期预览安全解析（崩溃回归）', () => {
  it('safeFindVarName 对未闭合字段 / 裸方括号返回 null 而不抛错', () => {
    for (const s of ['[]', '\\[', '\\[1:var(#a)', '\\[1:calc(', '', '\\xAA\\[']) {
      expect(() => safeFindVarName(s)).not.toThrow();
      expect(safeFindVarName(s)).toBeNull();
    }
  });

  it('safeFindVarName 仍能识别合法变量名', () => {
    expect(safeFindVarName('\\xAA\\[1:var(#addr)]\\x01')).toBe('addr');
  });

  it('templateByteSlots 宽容模式遇到未闭合字段返回字面字节而非抛错', () => {
    expect(() => templateByteSlots('AA\\[1:var(', 'ascii', true)).not.toThrow();
  });

  it('previewSweep 对非法模板返回 error 字段', () => {
    const r = previewSweep('\\[1:var(', 'ascii', 0, 3, 1, 'a', 3);
    expect(r.error).not.toBe('');
    expect(r.frames).toHaveLength(0);
  });
});
