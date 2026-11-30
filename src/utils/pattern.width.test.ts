import { describe, it, expect } from 'vitest';
import {
  buildReply,
  compileMatchPattern,
  matchPattern,
  probeBuffer,
  MAX_CAPTURE_WIDTH,
  MAX_CHECKSUM_WIDTH,
} from './pattern';

// 用字符码构造反斜杠，避免测试源码里堆叠转义符把人绕晕。
const BSL = String.fromCharCode(92);
/** 构造一个 \[expr] 字段 */
const f = (expr: string) => `${BSL}[${expr}]`;

const long = Uint8Array.from({ length: 255 }, (_, i) => i & 0xff);

describe('v1.8：捕获 / 跳过 / 回填宽度放宽到 255 字节', () => {
  it('宽度常量：捕获 255，校验仍为 8', () => {
    expect(MAX_CAPTURE_WIDTH).toBe(255);
    expect(MAX_CHECKSUM_WIDTH).toBe(8);
  });

  it(`${f('255:#token')} 一次捕获 255 字节并整帧精确匹配`, () => {
    const tokens = compileMatchPattern(f('255:#token'), 'ascii');
    const r = matchPattern(tokens, long);
    expect(r.matched).toBe(true);
    expect(r.consumed).toBe(255);
    expect(r.vars.token.length).toBe(255);
    expect([...r.vars.token]).toEqual([...long]);
  });

  it(`${f('255')} 可跳过 255 字节`, () => {
    const r = matchPattern(compileMatchPattern(f('255'), 'ascii'), long);
    expect(r.matched).toBe(true);
    expect(r.consumed).toBe(255);
  });

  it(`${f('255:gets(#token)')} 可回填 255 字节`, () => {
    const out = buildReply(f('255:gets(#token)'), 'ascii', { token: long });
    expect(out.length).toBe(255);
    expect([...out]).toEqual([...long]);
  });

  it('超过 255 的捕获宽度明确报错', () => {
    expect(() => compileMatchPattern(f('256:#token'), 'ascii')).toThrow(/1~255/);
    expect(() => compileMatchPattern(f('1000'), 'ascii')).toThrow(/1~255/);
    expect(() => compileMatchPattern(f('0:#token'), 'ascii')).toThrow(/1~255/);
  });

  it('calc 校验字段仍严格限制 1~8，不能借捕获放宽绕过', () => {
    for (const w of [9, 32, 255]) {
      expect(() => compileMatchPattern(f(`${w}:calc(0,-1,CRC16_MODBUS)`), 'ascii'))
        .toThrow(/校验字段宽度应为 1~8/);
    }
    // 合法宽度的校验字段仍可正常编译
    expect(compileMatchPattern(f('2:calc(0,-1,CRC16_MODBUS)'), 'ascii')).toHaveLength(1);
  });

  it('长帧在流式探针里也能命中（前导噪声 + 长捕获）', () => {
    const tokens = compileMatchPattern(`${BSL}xAA${f('255:#token')}`, 'ascii');
    const withNoise = Uint8Array.from([0x01, 0x02, 0xaa, ...long]);
    const probe = probeBuffer(tokens, withNoise);
    expect(probe.match).not.toBeNull();
    expect(probe.match!.offset).toBe(2);
    expect(probe.match!.vars.token.length).toBe(255);
  });

  it('捕获宽度与回填宽度不一致时仍报错', () => {
    expect(() => buildReply(f('254:gets(#token)'), 'ascii', { token: long }))
      .toThrow(/宽度 254 不符/);
  });
});
