// 报文搜索 / 过滤 / 高亮的纯函数层：不依赖 React / Electron，便于单测。
import type { LogLine } from '../types';

export type FilterMode = 'text' | 'hex' | 'regex';
export type FilterDir = 'all' | 'rx' | 'tx' | 'sys';

export interface FilterSpec {
  query: string;
  mode: FilterMode;
  dir: FilterDir;
  caseSensitive: boolean;
}

export const EMPTY_FILTER: FilterSpec = {
  query: '',
  mode: 'text',
  dir: 'all',
  caseSensitive: false,
};

export interface TextRange {
  start: number;
  end: number;
}

export interface TextPiece {
  text: string;
  hit: boolean;
}

/** 只保留十六进制字符，大写化；同时记录每个字符在原串中的位置，供高亮下标回映射。 */
export function compactHexWithMap(s: string): { text: string; map: number[] } {
  let text = '';
  const map: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (/[0-9a-fA-F]/.test(c)) {
      text += c.toUpperCase();
      map.push(i);
    }
  }
  return { text, map };
}

export function compactHex(s: string): string {
  return compactHexWithMap(s).text;
}

/** 返回错误码（由界面层翻译成中文）：空串表示可用。 */
export function filterError(spec: FilterSpec): string {
  const q = spec.query.trim();
  if (!q) return '';
  if (spec.mode === 'regex') {
    try {
      new RegExp(q, spec.caseSensitive ? 'g' : 'gi');
    } catch {
      return 'BAD_REGEX';
    }
  }
  if (spec.mode === 'hex' && compactHex(q).length === 0) return 'BAD_HEX';
  return '';
}

/** 计算一条文本里所有命中片段的下标区间（按原文坐标，hex 模式会自动回映射）。 */
export function matchRanges(text: string, spec: FilterSpec): TextRange[] {
  const q = spec.query.trim();
  if (!q || filterError(spec)) return [];

  if (spec.mode === 'regex') {
    let re: RegExp;
    try {
      re = new RegExp(q, spec.caseSensitive ? 'g' : 'gi');
    } catch {
      return [];
    }
    const out: TextRange[] = [];
    let m: RegExpExecArray | null;
    let guard = 0;
    while ((m = re.exec(text)) !== null && guard++ < 1000) {
      // 零宽匹配会让 lastIndex 停滞，手工推进避免死循环
      if (m[0].length === 0) {
        re.lastIndex += 1;
        continue;
      }
      out.push({ start: m.index, end: m.index + m[0].length });
    }
    return out;
  }

  if (spec.mode === 'hex') {
    const { text: hay, map } = compactHexWithMap(text);
    const needle = compactHex(q);
    if (!needle) return [];
    const out: TextRange[] = [];
    let from = 0;
    while (from <= hay.length - needle.length) {
      const i = hay.indexOf(needle, from);
      if (i < 0) break;
      out.push({ start: map[i], end: map[i + needle.length - 1] + 1 });
      from = i + needle.length;
    }
    return out;
  }

  const hay = spec.caseSensitive ? text : text.toLowerCase();
  const needle = spec.caseSensitive ? q : q.toLowerCase();
  const out: TextRange[] = [];
  let from = 0;
  while (from <= hay.length - needle.length) {
    const i = hay.indexOf(needle, from);
    if (i < 0) break;
    out.push({ start: i, end: i + needle.length });
    from = i + needle.length;
  }
  return out;
}

/** 把文本按命中区间切成可直接渲染的片段。 */
export function splitByRanges(text: string, ranges: TextRange[]): TextPiece[] {
  if (!ranges.length) return [{ text, hit: false }];
  const out: TextPiece[] = [];
  let cur = 0;
  for (const r of ranges) {
    const s = Math.max(cur, r.start);
    const e = Math.min(text.length, r.end);
    if (e <= s) continue;
    if (s > cur) out.push({ text: text.slice(cur, s), hit: false });
    out.push({ text: text.slice(s, e), hit: true });
    cur = e;
  }
  if (cur < text.length) out.push({ text: text.slice(cur), hit: false });
  return out;
}

/** 按方向 + 关键词过滤日志行；无有效条件时直接返回原数组，避免无谓拷贝。 */
export function filterLogLines(
  lines: LogLine[],
  spec: FilterSpec,
  textOf: (l: LogLine) => string,
): LogLine[] {
  const hasDir = spec.dir !== 'all';
  const hasQuery = !!spec.query.trim() && !filterError(spec);
  if (!hasDir && !hasQuery) return lines;
  return lines.filter((l) => {
    if (hasDir && l.dir !== spec.dir) return false;
    if (!hasQuery) return true;
    return matchRanges(textOf(l), spec).length > 0;
  });
}
