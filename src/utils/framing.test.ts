import { describe, expect, it } from 'vitest';
import type { LogLine } from '../types';
import { annotateFrames, formatDelta, groupFrames } from './framing';

const l = (key: string, ts: number, dir: LogLine['dir']): LogLine => ({ key, ts, dir, b64: '' });

describe('Δt 与帧边界分组', () => {
  it('计算相邻时间差，首条为 null', () => {
    const cells = annotateFrames([l('a', 1000, 'rx'), l('b', 1015, 'rx'), l('c', 1100, 'rx')], 50);
    expect(cells.map((c) => c.deltaMs)).toEqual([null, 15, 85]);
  });

  it('超过静默间隔切出新帧', () => {
    const cells = annotateFrames([l('a', 0, 'rx'), l('b', 10, 'rx'), l('c', 200, 'rx')], 50, false);
    expect(cells.map((c) => c.group)).toEqual([0, 0, 1]);
    expect(cells.map((c) => c.groupStart)).toEqual([true, false, true]);
  });

  it('方向切换也会切帧（可关闭）', () => {
    const lines = [l('a', 0, 'rx'), l('b', 1, 'tx')];
    expect(annotateFrames(lines, 1000)[1].groupStart).toBe(true);
    expect(annotateFrames(lines, 1000, false)[1].groupStart).toBe(false);
  });

  it('时钟回拨不产生负 Δt', () => {
    expect(annotateFrames([l('a', 500, 'rx'), l('b', 100, 'rx')], 50)[1].deltaMs).toBe(0);
  });

  it('groupFrames 汇总每帧起止与 RX/TX 条数', () => {
    const cells = annotateFrames(
      [l('a', 0, 'rx'), l('b', 5, 'rx'), l('c', 300, 'tx'), l('d', 310, 'tx')], 50, false
    );
    const groups = groupFrames(cells);
    expect(groups).toEqual([
      { index: 0, startTs: 0, endTs: 5, count: 2, rx: 2, tx: 0 },
      { index: 1, startTs: 300, endTs: 310, count: 2, rx: 0, tx: 2 },
    ]);
  });

  it('formatDelta 按量级切换单位', () => {
    expect(formatDelta(null)).toBe('-');
    expect(formatDelta(12)).toBe('12ms');
    expect(formatDelta(1500)).toBe('1.50s');
    expect(formatDelta(90_000)).toBe('1.5m');
  });
});
