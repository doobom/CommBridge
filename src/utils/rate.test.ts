import { describe, expect, it } from 'vitest';
import type { LogLine } from '../types';
import { formatBytesPerSec, rateSeries, rateStats, sparklinePath } from './rate';

const now = Date.now();
const l = (ts: number, dir: LogLine['dir'], len: number): LogLine => ({
  key: String(ts) + dir, ts, dir, b64: '', _len: len,
} as any);
const lenOf = (x: LogLine) => (x as any)._len as number;

describe('速率与稳定性统计', () => {
  it('分桶只统计窗口内的数据', () => {
    const lines = [l(now - 1000, 'rx', 100), l(now - 40_000, 'rx', 9999)];
    const s = rateSeries(lines, lenOf, 500, 30_000);
    expect(s.reduce((n, x) => n + x.rx, 0)).toBe(200); // 100 B / 500ms = 200 B/s 中的一格
    expect(s.length).toBe(60);
  });

  it('peak 与累计字节分别来自曲线和全量日志', () => {
    const lines = [l(now - 100, 'rx', 500), l(now - 90, 'tx', 250)];
    const s = rateSeries(lines, lenOf, 500, 30_000);
    const st = rateStats(lines, lenOf, s);
    expect(st.rxBytes).toBe(500);
    expect(st.txBytes).toBe(250);
    expect(st.peakRx).toBeGreaterThan(st.peakTx);
  });

  it('统计最小 / 平均 / 最大帧间隔', () => {
    const st = rateStats([l(0, 'rx', 1), l(10, 'rx', 1), l(40, 'rx', 1)], lenOf);
    expect(st.minGapMs).toBe(10);
    expect(st.maxGapMs).toBe(30);
    expect(st.avgGapMs).toBe(20);
    expect(st.durationMs).toBe(40);
  });

  it('空数据返回安全的零值', () => {
    const st = rateStats([], lenOf);
    expect(st.rxBytes).toBe(0);
    expect(st.minGapMs).toBeNull();
    expect(st.firstTs).toBeNull();
    expect(sparklinePath([], 100, 50)).toBe('');
  });

  it('sparkline 全部落在画布范围内', () => {
    const pts = sparklinePath([0, 50, 100], 100, 50).split(' ').map((p) => p.split(',').map(Number));
    for (const [x, y] of pts) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(100);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(50);
    }
  });

  it('formatBytesPerSec 自动切换单位', () => {
    expect(formatBytesPerSec(12)).toBe('12 B/s');
    expect(formatBytesPerSec(2048)).toBe('2.0 KB/s');
    expect(formatBytesPerSec(2 * 1024 * 1024)).toBe('2.00 MB/s');
  });
});
