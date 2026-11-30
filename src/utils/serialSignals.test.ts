import { describe, expect, it } from 'vitest';
import { fallbackModem, MODEM_LINES, normalizeModemBits } from './serialSignals';

describe('normalizeModemBits — 完整串口信号线模型', () => {
  it('打过 RI 补丁的原生 get() 返回值：四条输入线全部可用', () => {
    const r = normalizeModemBits({ cts: true, dsr: false, dcd: true, ri: false, lowLatency: false });
    expect(r.source).toBe('native');
    expect(r.cts).toBe(true);
    expect(r.dsr).toBe(false);
    expect(r.dcd).toBe(true);
    expect(r.ri).toBe(false);
    expect(r.supported).toEqual({ cts: true, dsr: true, dcd: true, ri: true });
  });

  it('旧二进制只上报 cts/dsr/dcd：RI 必须标为未知 + 不支持，不能伪装成低电平', () => {
    const r = normalizeModemBits({ cts: false, dsr: false, dcd: false });
    expect(r.ri).toBeNull();
    expect(r.supported.ri).toBe(false);
    expect(r.supported.dcd).toBe(true);
    expect(r.dcd).toBe(false);
  });

  it('POSIX 别名 rng 也能识别为 RI', () => {
    const r = normalizeModemBits({ cts: true, dsr: false, dcd: false, rng: true });
    expect(r.ri).toBe(true);
    expect(r.supported.ri).toBe(true);
  });

  it('缺失字段逐条标 null / 不支持', () => {
    const r = normalizeModemBits({ cts: true });
    expect(r.cts).toBe(true);
    expect(r.dsr).toBeNull();
    expect(r.dcd).toBeNull();
    expect(r.ri).toBeNull();
    expect(r.supported).toEqual({ cts: true, dsr: false, dcd: false, ri: false });
  });

  it('非对象 / null 走 fallback，所有线都未知', () => {
    for (const bad of [null, undefined, 0, 'x']) {
      const r = normalizeModemBits(bad);
      expect(r).toEqual(fallbackModem());
      expect(r.source).toBe('fallback');
      expect(r.cts).toBeNull();
      expect(r.ri).toBeNull();
    }
  });

  it('展示顺序固定为 CTS / DSR / DCD / RI', () => {
    expect(MODEM_LINES).toEqual(['cts', 'dsr', 'dcd', 'ri']);
  });
});
