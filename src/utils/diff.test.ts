import { describe, expect, it } from 'vitest';
import { diffBytes, diffSummary, hexChunks } from './diff';

const b = (...xs: number[]) => new Uint8Array(xs);

describe('帧比对', () => {
  it('完全相同的两帧没有差异', () => {
    const d = diffBytes(b(1, 2, 3), b(1, 2, 3));
    expect(d.same).toBe(3);
    expect(d.changed).toBe(0);
    expect(d.aMarks).toEqual([false, false, false]);
  });

  it('逐字节标出差异位置', () => {
    const d = diffBytes(b(0xaa, 0x55, 0x01), b(0xaa, 0x66, 0x01));
    expect(d.aMarks).toEqual([false, true, false]);
    expect(d.bMarks).toEqual([false, true, false]);
    expect(d.changed).toBe(1);
  });

  it('长度不同时多出的字节全部标差异', () => {
    const d = diffBytes(b(1, 2, 3), b(1));
    expect(d.onlyA).toBe(2);
    expect(d.onlyB).toBe(0);
    expect(d.aMarks).toEqual([false, true, true]);
  });

  it('hexChunks 合并连续同状态片段', () => {
    const chunks = hexChunks(b(0xaa, 0x55, 0x01), [false, true, true]);
    expect(chunks.map((c) => c.hit)).toEqual([false, true]);
    expect(chunks.map((c) => c.text).join('')).toBe('AA 55 01 ');
  });

  it('diffSummary 计算相同比例', () => {
    const s = diffSummary(diffBytes(b(1, 2, 3, 4), b(1, 2, 9, 4)));
    expect(s.total).toBe(4);
    expect(s.changed).toBe(1);
    expect(s.ratio).toBe(0.75);
  });
});
