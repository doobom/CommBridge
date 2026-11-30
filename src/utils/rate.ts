// 收发速率与稳定性统计：完全基于已经渲染的日志行计算，不新增主进程事件。
import type { LogLine } from '../types';

export interface RateBucket {
  ts: number;
  rx: number; // B/s
  tx: number; // B/s
}

export interface RateStats {
  rxBytes: number;
  txBytes: number;
  rxFrames: number;
  txFrames: number;
  sysLines: number;
  firstTs: number | null;
  lastTs: number | null;
  durationMs: number;
  minGapMs: number | null;
  maxGapMs: number | null;
  avgGapMs: number | null;
  peakRx: number;
  peakTx: number;
}

/** 以最近 windowMs 为窗口，按 bucketMs 分桶计算 B/s；lenOf 由调用方提供（避免重复解码 base64）。 */
export function rateSeries(
  lines: LogLine[],
  lenOf: (l: LogLine) => number,
  bucketMs = 500,
  windowMs = 30_000,
): RateBucket[] {
  const b = Math.max(50, Math.floor(bucketMs));
  const count = Math.max(2, Math.ceil(windowMs / b));
  const end = Date.now();
  const start = end - count * b;
  const rx = new Array<number>(count).fill(0);
  const tx = new Array<number>(count).fill(0);
  for (const l of lines) {
    if (l.ts < start || l.ts > end) continue;
    const i = Math.min(count - 1, Math.floor((l.ts - start) / b));
    const n = lenOf(l);
    if (l.dir === 'rx') rx[i] += n;
    else if (l.dir === 'tx') tx[i] += n;
  }
  const k = 1000 / b;
  return rx.map((v, i) => ({ ts: start + i * b, rx: v * k, tx: tx[i] * k }));
}

export function rateStats(lines: LogLine[], lenOf: (l: LogLine) => number, series: RateBucket[] = []): RateStats {
  const out: RateStats = {
    rxBytes: 0,
    txBytes: 0,
    rxFrames: 0,
    txFrames: 0,
    sysLines: 0,
    firstTs: lines.length ? lines[0].ts : null,
    lastTs: lines.length ? lines[lines.length - 1].ts : null,
    durationMs: 0,
    minGapMs: null,
    maxGapMs: null,
    avgGapMs: null,
    peakRx: 0,
    peakTx: 0,
  };
  let prev: number | null = null;
  let gapSum = 0;
  let gapCount = 0;
  for (const l of lines) {
    const n = lenOf(l);
    if (l.dir === 'rx') { out.rxBytes += n; out.rxFrames += 1; }
    else if (l.dir === 'tx') { out.txBytes += n; out.txFrames += 1; }
    else out.sysLines += 1;
    if (prev !== null) {
      const g = Math.max(0, l.ts - prev);
      out.minGapMs = out.minGapMs === null ? g : Math.min(out.minGapMs, g);
      out.maxGapMs = out.maxGapMs === null ? g : Math.max(out.maxGapMs, g);
      gapSum += g;
      gapCount += 1;
    }
    prev = l.ts;
  }
  if (out.firstTs !== null && out.lastTs !== null) out.durationMs = Math.max(0, out.lastTs - out.firstTs);
  if (gapCount) out.avgGapMs = gapSum / gapCount;
  for (const s of series) {
    out.peakRx = Math.max(out.peakRx, s.rx);
    out.peakTx = Math.max(out.peakTx, s.tx);
  }
  return out;
}

/** 生成 SVG polyline 的 points 字符串；空数据返回空串。 */
export function sparklinePath(values: number[], w: number, h: number, pad = 3): string {
  if (!values.length) return '';
  const max = Math.max(1, ...values);
  const step = values.length > 1 ? w / (values.length - 1) : w;
  return values
    .map((v, i) => `${(i * step).toFixed(1)},${(h - pad - (v / max) * (h - pad * 2)).toFixed(1)}`)
    .join(' ');
}

export function formatBytesPerSec(v: number): string {
  if (v < 1024) return `${v.toFixed(0)} B/s`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB/s`;
  return `${(v / 1024 / 1024).toFixed(2)} MB/s`;
}
