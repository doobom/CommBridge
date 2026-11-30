// 帧比对：逐字节标出两帧的差异，供数据视图高亮显示。

export interface ByteDiff {
  aMarks: boolean[];
  bMarks: boolean[];
  same: number;
  changed: number;
  onlyA: number;
  onlyB: number;
}

export function diffBytes(a: Uint8Array, b: Uint8Array): ByteDiff {
  const n = Math.min(a.length, b.length);
  const aMarks = new Array<boolean>(a.length).fill(false);
  const bMarks = new Array<boolean>(b.length).fill(false);
  let same = 0;
  let changed = 0;
  for (let i = 0; i < n; i++) {
    if (a[i] === b[i]) same += 1;
    else {
      changed += 1;
      aMarks[i] = true;
      bMarks[i] = true;
    }
  }
  for (let i = n; i < a.length; i++) aMarks[i] = true;
  for (let i = n; i < b.length; i++) bMarks[i] = true;
  return {
    aMarks,
    bMarks,
    same,
    changed,
    onlyA: Math.max(0, a.length - n),
    onlyB: Math.max(0, b.length - n),
  };
}

export interface HexChunk {
  text: string;
  hit: boolean;
}

/** 把字节序列拼成 HEX 文本，并按差异标记合并成连续片段，减少 DOM 节点数。 */
export function hexChunks(bytes: Uint8Array, marks: boolean[]): HexChunk[] {
  const out: HexChunk[] = [];
  for (let i = 0; i < bytes.length; i++) {
    const hit = !!marks[i];
    const text = bytes[i].toString(16).toUpperCase().padStart(2, '0') + ' ';
    const last = out[out.length - 1];
    if (last && last.hit === hit) last.text += text;
    else out.push({ text, hit });
  }
  return out;
}

/** 差异摘要（纯数值，界面层自行组织文案）。 */
export function diffSummary(d: ByteDiff): { total: number; same: number; changed: number; ratio: number } {
  const total = d.aMarks.length;
  return {
    total,
    same: d.same,
    changed: d.changed + d.onlyA + d.onlyB,
    ratio: total === 0 ? 0 : d.same / total,
  };
}
