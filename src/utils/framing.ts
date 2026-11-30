// 帧间隔 Δt 与帧边界分组：把「静默间隔」这套判据抽成纯函数，供数据视图复用。
import type { LogLine } from '../types';

export interface FrameCell {
  line: LogLine;
  /** 与上一条日志的时间差；首条为 null */
  deltaMs: number | null;
  /** 从 0 开始的分组序号 */
  group: number;
  /** 是否为该组首帧（用于画分隔线 / 帧头标记） */
  groupStart: boolean;
}

export interface FrameGroup {
  index: number;
  startTs: number;
  endTs: number;
  count: number;
  rx: number;
  tx: number;
}

/**
 * 按「相邻时间间隔 > gapMs」切帧；方向切换也默认切开，避免把一次请求和一次应答混成同帧。
 * 时间倒序（极端情况下系统时钟回拨）按 0 处理，不产生负 Δt。
 */
export function annotateFrames(
  lines: LogLine[],
  gapMs: number,
  splitOnDirChange = true,
): FrameCell[] {
  const gap = Math.max(0, Number.isFinite(gapMs) ? gapMs : 0);
  let group = 0;
  let prev: LogLine | null = null;
  return lines.map((line, i) => {
    const deltaMs = i === 0 || !prev ? null : Math.max(0, line.ts - (prev as LogLine).ts);
    const dirChanged = splitOnDirChange && !!prev && (prev as LogLine).dir !== line.dir;
    const isNew = i === 0 || (deltaMs !== null && deltaMs > gap) || dirChanged;
    if (isNew && i > 0) group += 1;
    const cell: FrameCell = { line, deltaMs, group, groupStart: isNew };
    prev = line;
    return cell;
  });
}

export function groupFrames(cells: FrameCell[]): FrameGroup[] {
  const out: FrameGroup[] = [];
  for (const c of cells) {
    let g = out[out.length - 1];
    if (!g || g.index !== c.group) {
      g = {
        index: c.group,
        startTs: c.line.ts,
        endTs: c.line.ts,
        count: 0,
        rx: 0,
        tx: 0,
      };
      out.push(g);
    }
    g.endTs = c.line.ts;
    g.count += 1;
    if (c.line.dir === 'rx') g.rx += 1;
    else if (c.line.dir === 'tx') g.tx += 1;
  }
  return out;
}

/** 界面用的紧凑时间差文本（纯 ASCII，避免混入 i18n 文案）。 */
export function formatDelta(ms: number | null): string {
  if (ms === null) return '-';
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)}s`;
  if (ms < 3_600_000) return `${(ms / 60_000).toFixed(1)}m`;
  return `${(ms / 3_600_000).toFixed(1)}h`;
}
