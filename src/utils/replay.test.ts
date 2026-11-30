import { describe, expect, it } from 'vitest';
import type { LogLine } from '../types';
import {
  makeRecording, parseRecording, recordingDuration, replaySteps, RECORDING_KIND,
} from './replay';

const lines: LogLine[] = [
  { key: '1', ts: 1000, dir: 'tx', b64: 'AA' },
  { key: '2', ts: 1020, dir: 'sys', b64: 'c3lz' },
  { key: '3', ts: 1100, dir: 'rx', b64: 'Qg==', peer: '1.2.3.4:5' },
];

describe('录制 / 回放', () => {
  it('录制只保留 RX / TX 并带上 peer', () => {
    const rec = makeRecording('s1', 'COM1', lines);
    expect(rec.kind).toBe(RECORDING_KIND);
    expect(rec.frames.length).toBe(2);
    expect(rec.frames[0]).toEqual({ ts: 1000, dir: 'tx', b64: 'AA' });
    expect(rec.frames[1].peer).toBe('1.2.3.4:5');
    expect(rec.startedAt).toBe(1000);
  });

  it('录制文件可往返解析，并按时间排序', () => {
    const text = JSON.stringify(makeRecording('s1', 'COM1', [...lines].reverse()));
    const r = parseRecording(text);
    expect(r.ok).toBe(true);
    expect(r.recording!.frames.map((f) => f.ts)).toEqual([1000, 1100]);
    expect(recordingDuration(r.recording!)).toBe(100);
  });

  it('非法 / 空录制给出错误码', () => {
    expect(parseRecording('{').error).toBe('BAD_JSON');
    expect(parseRecording('{"kind":"other"}').error).toBe('BAD_RECORDING');
    expect(parseRecording(JSON.stringify({ kind: RECORDING_KIND, frames: [] })).error).toBe('EMPTY_RECORDING');
  });

  it('解析时丢弃非法帧但保留合法帧', () => {
    const r = parseRecording(JSON.stringify({
      kind: RECORDING_KIND,
      frames: [{ ts: 1, dir: 'tx', b64: 'AA' }, { ts: 2, dir: 'bad' }, null],
    }));
    expect(r.ok).toBe(true);
    expect(r.recording!.frames.length).toBe(1);
  });

  it('回放步骤按原始间隔，倍速会等比缩短', () => {
    const rec = makeRecording('s1', 'COM1', lines);
    expect(replaySteps(rec.frames, 1).map((s) => s.delayMs)).toEqual([0, 100]);
    expect(replaySteps(rec.frames, 2).map((s) => s.delayMs)).toEqual([0, 50]);
  });

  it('超长空档被上限截断，避免回放卡死', () => {
    const frames = [
      { ts: 0, dir: 'tx' as const, b64: 'AA' },
      { ts: 3_600_000, dir: 'tx' as const, b64: 'BB' },
    ];
    expect(replaySteps(frames, 1)[1].delayMs).toBe(30_000);
  });
});
