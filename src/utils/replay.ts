// 录制 / 按原始时间节奏回放：录制文件是自描述的 JSON，可跨机器复现现场。
import type { LogLine, RecordedFrame, Recording } from '../types';

export const RECORDING_KIND = 'commbridge-recording';
export const RECORDING_VERSION = 1;
export const MAX_RECORD_FRAMES = 20_000;

export interface ReplayStep {
  frame: RecordedFrame;
  /** 相对上一步应等待的毫秒数（已按倍速换算） */
  delayMs: number;
}

export function makeRecording(sessionId: string, sessionName: string, lines: LogLine[]): Recording {
  const frames: RecordedFrame[] = lines
    .filter((l) => l.dir === 'rx' || l.dir === 'tx')
    .slice(-MAX_RECORD_FRAMES)
    .map((l) => ({ ts: l.ts, dir: l.dir as 'rx' | 'tx', b64: l.b64, ...(l.peer ? { peer: l.peer } : {}) }));
  return {
    kind: RECORDING_KIND,
    version: RECORDING_VERSION,
    sessionId,
    sessionName,
    startedAt: frames.length ? frames[0].ts : Date.now(),
    frames,
  };
}

export function parseRecording(text: string): { ok: boolean; recording?: Recording; error?: string } {
  let raw: any;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'BAD_JSON' };
  }
  if (!raw || raw.kind !== RECORDING_KIND || !Array.isArray(raw.frames)) {
    return { ok: false, error: 'BAD_RECORDING' };
  }
  const frames: RecordedFrame[] = [];
  for (const f of raw.frames) {
    if (!f || typeof f.b64 !== 'string' || (f.dir !== 'rx' && f.dir !== 'tx')) continue;
    frames.push({
      ts: Number.isFinite(Number(f.ts)) ? Number(f.ts) : Date.now(),
      dir: f.dir,
      b64: f.b64,
      ...(typeof f.peer === 'string' ? { peer: f.peer } : {}),
    });
    if (frames.length >= MAX_RECORD_FRAMES) break;
  }
  if (!frames.length) return { ok: false, error: 'EMPTY_RECORDING' };
  frames.sort((a, b) => a.ts - b.ts);
  return {
    ok: true,
    recording: {
      kind: RECORDING_KIND,
      version: RECORDING_VERSION,
      sessionId: String(raw.sessionId || ''),
      sessionName: String(raw.sessionName || ''),
      startedAt: frames[0].ts,
      frames,
    },
  };
}

/**
 * 按原始帧间隔生成回放步骤；speed>1 表示加速。
 * 单步等待上限 30s，避免录制里出现小时级空档时回放卡死。
 */
export function replaySteps(frames: RecordedFrame[], speed = 1, capMs = 30_000): ReplayStep[] {
  const k = Math.max(0.05, Number(speed) || 1);
  return frames.map((frame, i) => {
    const gap = i === 0 ? 0 : Math.max(0, frame.ts - frames[i - 1].ts);
    return { frame, delayMs: Math.min(capMs, Math.round(gap / k)) };
  });
}

export function recordingDuration(rec: Recording): number {
  if (rec.frames.length < 2) return 0;
  return Math.max(0, rec.frames[rec.frames.length - 1].ts - rec.frames[0].ts);
}
