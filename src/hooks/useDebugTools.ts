// 数据视图的「录制回放 / 文件流发送」状态机。
// 放在 DataView 挂载周期内（而不是某个可折叠面板里），保证切换面板时录制不丢。
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CommController } from './useComm';
import type { LogLine, PickedFile, RecordedFrame, Recording, Session } from '../types';
import { bytesToBase64, base64ToBytes } from '../utils/base64';
import {
  makeRecording, parseRecording, recordingDuration, replaySteps,
  RECORDING_KIND, RECORDING_VERSION, MAX_RECORD_FRAMES,
} from '../utils/replay';
import { tr } from '../i18n/strings';

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)));
const utf8 = new TextEncoder();

export function useDebugTools(session: Session, comm: CommController) {
  const [recording, setRecording] = useState(false);
  const [recordCount, setRecordCount] = useState(0);
  const [clip, setClip] = useState<Recording | null>(null);
  const [clipName, setClipName] = useState('');
  const [replayRunning, setReplayRunning] = useState(false);
  const [replayProgress, setReplayProgress] = useState('');
  const [speed, setSpeed] = useState(1);
  const [message, setMessage] = useState('');

  const [file, setFile] = useState<PickedFile | null>(null);
  const [fileSending, setFileSending] = useState(false);
  const [fileProgress, setFileProgress] = useState('');
  const [chunkSize, setChunkSize] = useState(1024);
  const [intervalMs, setIntervalMs] = useState(20);

  const framesRef = useRef<RecordedFrame[]>([]);
  const lastKeyRef = useRef('');
  const lastSessionRef = useRef(session.id);
  const replayCancelRef = useRef(false);
  const fileCancelRef = useRef(false);

  // 录制 / 回放 / 文件发送都是「单会话」行为：切换会话时立即复位，
  // 否则 A 会话的 lastKey 会被拿去查 B 会话的日志，导致录制内容串台。
  useEffect(() => {
    if (lastSessionRef.current === session.id) return;
    lastSessionRef.current = session.id;
    replayCancelRef.current = true;
    fileCancelRef.current = true;
    setReplayRunning(false);
    setFileSending(false);
    if (recording) setMessage(tr('录制完成：共 {n} 帧', { n: framesRef.current.length }));
    setRecording(false);
    framesRef.current = [];
    lastKeyRef.current = '';
    setRecordCount(0);
    setClip(null);
    setClipName('');
  }, [session.id, recording]);

  // 录制借助 linesVersion 增量跟随：不新增 IPC 订阅，也不会漏掉高频帧。
  useEffect(() => {
    if (!recording) return;
    const arr = comm.getLines(session.id);
    let start = arr.length;
    if (lastKeyRef.current) {
      const i = arr.findIndex((l) => l.key === lastKeyRef.current);
      if (i >= 0) start = i + 1;
    }
    for (let i = start; i < arr.length; i++) {
      const l = arr[i];
      if (l.dir !== 'rx' && l.dir !== 'tx') continue;
      if (framesRef.current.length >= MAX_RECORD_FRAMES) break;
      framesRef.current.push({ ts: l.ts, dir: l.dir, b64: l.b64, ...(l.peer ? { peer: l.peer } : {}) });
    }
    if (arr.length) lastKeyRef.current = arr[arr.length - 1].key;
    setRecordCount(framesRef.current.length);
  }, [comm.linesVersion, recording, session.id, comm]);

  const startRecord = useCallback(() => {
    framesRef.current = [];
    setRecordCount(0);
    const arr = comm.getLines(session.id);
    lastKeyRef.current = arr.length ? arr[arr.length - 1].key : '';
    setClip(null);
    setClipName('');
    setRecording(true);
    setMessage(tr('录制中：从现在开始记录新的收发帧'));
  }, [comm, session.id]);

  const stopRecord = useCallback(() => {
    setRecording(false);
    const fake: LogLine[] = framesRef.current.map((f, i) => ({
      key: `rec_${i}`, ts: f.ts, dir: f.dir, b64: f.b64, peer: f.peer,
    }));
    const rec = makeRecording(session.id, session.name, fake);
    setClip(rec);
    setClipName(`${rec.frames.length} frames / ${recordingDuration(rec)} ms`);
    setMessage(tr('录制完成：共 {n} 帧', { n: rec.frames.length }));
  }, [session.id, session.name]);

  const saveRecord = useCallback(async () => {
    if (!clip) { setMessage(tr('当前没有可保存的录制')); return; }
    const name = `commbridge-replay-${new Date(clip.startedAt).toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
    const res = await window.api.saveLog(
      bytesToBase64(utf8.encode(JSON.stringify(clip, null, 2))),
      name
    );
    setMessage(res.ok ? tr('已保存：{path}', { path: res.path || '' }) : tr('保存失败：{msg}', { msg: res.message || '' }));
  }, [clip]);

  const loadRecord = useCallback(async () => {
    const picked = await window.api.pickFile('recording');
    if (!picked) return;
    try {
      const text = await window.api.readTextFile(picked.path);
      const res = parseRecording(text);
      if (!res.ok || !res.recording) {
        setMessage(tr('录制文件无效：{code}', { code: res.error || '' }));
        return;
      }
      setClip(res.recording);
      setClipName(`${picked.name} · ${res.recording.frames.length} frames / ${recordingDuration(res.recording)} ms`);
      setMessage(tr('已载入录制：{name}', { name: picked.name }));
    } catch (err: any) {
      setMessage(tr('读取失败：{msg}', { msg: err?.message || String(err) }));
    }
  }, []);

  const stopReplay = useCallback(() => {
    replayCancelRef.current = true;
    setReplayRunning(false);
  }, []);

  const playRecord = useCallback(async () => {
    if (!clip || replayRunning) {
      if (!clip) setMessage(tr('请先录制或载入一个录制文件'));
      return;
    }
    replayCancelRef.current = false;
    setReplayRunning(true);
    const steps = replaySteps(clip.frames, speed);
    const peer = comm.targets[session.id] || undefined;
    comm.injectLine(
      session.id,
      'sys',
      bytesToBase64(utf8.encode(`[replay start] ${steps.length} frames @ ${speed}x`)),
      undefined,
      Date.now()
    );
    for (let i = 0; i < steps.length; i++) {
      if (replayCancelRef.current) break;
      if (steps[i].delayMs) await wait(steps[i].delayMs);
      if (replayCancelRef.current) break;
      const f = steps[i].frame;
      if (f.dir === 'tx') await comm.sendData(session.id, f.b64, peer);
      else comm.injectLine(session.id, 'rx', f.b64, f.peer ? `replay:${f.peer}` : 'replay', Date.now());
      setReplayProgress(`${i + 1} / ${steps.length}`);
    }
    if (!replayCancelRef.current) {
      comm.injectLine(session.id, 'sys', bytesToBase64(utf8.encode('[replay done]')), undefined, Date.now());
    }
    setReplayRunning(false);
    setMessage(tr('回放结束'));
  }, [clip, replayRunning, speed, comm, session.id]);

  const pickBinary = useCallback(async () => {
    const picked = await window.api.pickFile('binary');
    if (picked) {
      setFile(picked);
      setMessage(tr('已选择文件：{name}（{size} 字节）', { name: picked.name, size: picked.size }));
    }
  }, []);

  const stopFileSend = useCallback(() => {
    fileCancelRef.current = true;
    setFileSending(false);
  }, []);

  const startFileSend = useCallback(async () => {
    if (!file || fileSending) {
      if (!file) setMessage(tr('请先选择要发送的文件'));
      return;
    }
    fileCancelRef.current = false;
    setFileSending(true);
    const size = Math.max(1, Math.min(1024 * 1024, Math.floor(chunkSize)));
    const gap = Math.max(0, Math.floor(intervalMs));
    const peer = comm.targets[session.id] || undefined;
    let offset = 0;
    let count = 0;
    try {
      while (offset < file.size && !fileCancelRef.current) {
        const b64 = await window.api.readFileChunk(file.path, offset, size);
        if (!b64) break;
        const n = base64ToBytes(b64).length;
        const res = await comm.sendData(session.id, b64, peer);
        if (!res.ok) {
          setMessage(tr('发送中断：{msg}', { msg: res.message || '' }));
          break;
        }
        offset += n;
        count += 1;
        setFileProgress(`${Math.min(100, Math.round((offset / file.size) * 100))}% · ${offset} / ${file.size} B · ${count} chunks`);
        if (gap) await wait(gap);
      }
      if (!fileCancelRef.current && offset >= file.size) {
        setMessage(tr('文件发送完成：共 {n} 个分块', { n: count }));
      }
    } catch (err: any) {
      setMessage(tr('发送失败：{msg}', { msg: err?.message || String(err) }));
    } finally {
      setFileSending(false);
    }
  }, [file, fileSending, chunkSize, intervalMs, comm, session.id]);

  return {
    recording, recordCount, clip, clipName, replayRunning, replayProgress, speed, setSpeed,
    startRecord, stopRecord, saveRecord, loadRecord, playRecord, stopReplay,
    file, fileSending, fileProgress, chunkSize, setChunkSize, intervalMs, setIntervalMs,
    pickBinary, startFileSend, stopFileSend, message, setMessage,
    // 供界面显示版本标识
    recordingKind: RECORDING_KIND,
    recordingVersion: RECORDING_VERSION,
  };
}

export type DebugTools = ReturnType<typeof useDebugTools>;
