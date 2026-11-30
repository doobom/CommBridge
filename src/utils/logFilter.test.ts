import { describe, expect, it } from 'vitest';
import type { LogLine } from '../types';
import {
  EMPTY_FILTER, compactHex, filterError, filterLogLines, matchRanges, splitByRanges, type FilterSpec,
} from './logFilter';

const line = (key: string, dir: LogLine['dir'], text: string): LogLine => ({
  key, ts: 1, dir, b64: text,
});
const spec = (p: Partial<FilterSpec>): FilterSpec => ({ ...EMPTY_FILTER, ...p });

describe('报文搜索 / 高亮', () => {
  it('文本模式大小写不敏感并返回全部命中区间', () => {
    const r = matchRanges('Error ERROR error', spec({ query: 'error' }));
    expect(r).toEqual([{ start: 0, end: 5 }, { start: 6, end: 11 }, { start: 12, end: 17 }]);
  });

  it('区分大小写时只命中精确写法', () => {
    const r = matchRanges('Error ERROR', spec({ query: 'ERROR', caseSensitive: true }));
    expect(r).toEqual([{ start: 6, end: 11 }]);
  });

  it('空查询不产生命中', () => {
    expect(matchRanges('anything', EMPTY_FILTER)).toEqual([]);
  });

  it('HEX 模式忽略空格并回映射到原文坐标', () => {
    expect(compactHex('AA 55 - 0F')).toBe('AA550F');
    const r = matchRanges('AA 55 0F 12', spec({ query: '55 0f', mode: 'hex' }));
    expect(r).toEqual([{ start: 3, end: 8 }]);
  });

  it('HEX 查询里没有十六进制字符时报错', () => {
    expect(filterError(spec({ query: 'zz', mode: 'hex' }))).toBe('BAD_HEX');
  });

  it('非法正则返回错误码且不抛异常', () => {
    const bad = spec({ query: '([', mode: 'regex' });
    expect(filterError(bad)).toBe('BAD_REGEX');
    expect(matchRanges('anything', bad)).toEqual([]);
  });

  it('正则零宽匹配不会死循环', () => {
    const r = matchRanges('abc', spec({ query: '(?=b)', mode: 'regex' }));
    expect(Array.isArray(r)).toBe(true);
  });

  it('splitByRanges 还原原文且标出命中片段', () => {
    const pieces = splitByRanges('aXXbXXc', [{ start: 1, end: 3 }, { start: 4, end: 6 }]);
    expect(pieces.map((p) => p.text).join('')).toBe('aXXbXXc');
    expect(pieces.filter((p) => p.hit).map((p) => p.text)).toEqual(['XX', 'XX']);
  });

  it('过滤方向 + 关键词；无有效条件时返回原数组', () => {
    const lines = [line('a', 'rx', 'AA 55'), line('b', 'tx', 'AA 55'), line('c', 'sys', 'other')];
    expect(filterLogLines(lines, EMPTY_FILTER, (l) => l.b64)).toBe(lines);
    expect(filterLogLines(lines, spec({ dir: 'rx' }), (l) => l.b64).map((l) => l.key)).toEqual(['a']);
    expect(filterLogLines(lines, spec({ query: '55' }), (l) => l.b64).map((l) => l.key)).toEqual(['a', 'b']);
    expect(filterLogLines(lines, spec({ query: '55', dir: 'tx' }), (l) => l.b64).map((l) => l.key)).toEqual(['b']);
  });

  it('非法正则时只按方向过滤，不会把全部行误删', () => {
    const lines = [line('a', 'rx', 'AA'), line('b', 'tx', 'BB')];
    const out = filterLogLines(lines, spec({ query: '([', mode: 'regex', dir: 'rx' }), (l) => l.b64);
    expect(out.map((l) => l.key)).toEqual(['a']);
  });
});
