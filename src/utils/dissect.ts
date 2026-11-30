// 轻量协议字段解析：用「名称,偏移,长度,类型,字节序,进制」的纯文本模板描述字段树，
// 不实现完整协议栈（不做 Modbus 主站 / 从站状态机），只负责把一帧字节拆成可读字段。
// 偏移支持负数：从帧尾倒数，例如 crc,-2,2,hex,big,16。

export type FieldType = 'uint' | 'int' | 'hex' | 'ascii' | 'bits';
export type Endian = 'big' | 'little';

export interface FieldDef {
  name: string;
  offset: number;
  length: number;
  type: FieldType;
  endian: Endian;
  radix: 10 | 16;
}

export interface ParsedField {
  name: string;
  offset: number;
  length: number;
  rawHex: string;
  value: string;
  error?: string;
}

export interface DissectPreset {
  id: string;
  text: string;
}

const TYPES: FieldType[] = ['uint', 'int', 'hex', 'ascii', 'bits'];

/** 解析字段定义文本；无法识别的行静默跳过并计数，不让一条笔误毁掉整张表。 */
export function parseFieldDefs(text: string): { fields: FieldDef[]; skipped: number } {
  const fields: FieldDef[] = [];
  let skipped = 0;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const p = line.split(',').map((x) => x.trim());
    if (p.length < 3 || !p[0]) { skipped += 1; continue; }
    const offset = Number(p[1]);
    const length = Number(p[2]);
    if (!Number.isFinite(offset) || !Number.isFinite(length) || length <= 0 || length > 64) {
      skipped += 1;
      continue;
    }
    const type = (p[3] || 'uint') as FieldType;
    if (!TYPES.includes(type)) { skipped += 1; continue; }
    fields.push({
      name: p[0],
      offset: Math.trunc(offset),
      length: Math.trunc(length),
      type,
      endian: p[4] === 'little' ? 'little' : 'big',
      radix: p[5] === '16' ? 16 : 10,
    });
  }
  return { fields, skipped };
}

function hexOf(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
}

function numberValue(slice: Uint8Array, def: FieldDef): string {
  if (slice.length > 6) {
    // 超过 48 位时按大整数字符串处理，避免 Number 精度丢失
    let n = 0n;
    if (def.endian === 'big') {
      for (const b of slice) n = (n << 8n) | BigInt(b);
    } else {
      for (let i = slice.length - 1; i >= 0; i--) n = (n << 8n) | BigInt(slice[i]);
    }
    let v = n;
    if (def.type === 'int' && slice.length && (def.endian === 'big' ? slice[0] : slice[slice.length - 1]) & 0x80) {
      v = n - (1n << BigInt(slice.length * 8));
    }
    return def.radix === 16 ? `0x${v.toString(16).toUpperCase()}` : v.toString();
  }
  let n = 0;
  if (def.endian === 'big') for (const b of slice) n = n * 256 + b;
  else for (let i = slice.length - 1; i >= 0; i--) n = n * 256 + slice[i];
  if (def.type === 'int') {
    const bits = slice.length * 8;
    if (n >= 2 ** (bits - 1)) n -= 2 ** bits;
  }
  return def.radix === 16 ? `0x${n.toString(16).toUpperCase()}` : String(n);
}

export function dissect(bytes: Uint8Array, fields: FieldDef[]): ParsedField[] {
  return fields.map((def) => {
    const start = def.offset < 0 ? bytes.length + def.offset : def.offset;
    const end = start + def.length;
    if (start < 0 || end > bytes.length || start >= bytes.length) {
      return { name: def.name, offset: start, length: def.length, rawHex: '', value: '', error: 'OOR' };
    }
    const slice = bytes.subarray(start, end);
    const rawHex = hexOf(slice);
    let value = '';
    if (def.type === 'hex') value = rawHex;
    else if (def.type === 'ascii') value = new TextDecoder().decode(slice);
    else if (def.type === 'bits') value = [...slice].map((b) => b.toString(2).padStart(8, '0')).join(' ');
    else value = numberValue(slice, def);
    return { name: def.name, offset: start, length: def.length, rawHex, value };
  });
}

/** 预置模板只描述字段布局，界面层负责把 id 翻译成中文标签。 */
export const DISSECT_PRESETS: DissectPreset[] = [
  {
    id: 'modbus-rtu',
    text: [
      '# Modbus RTU request / response (first bytes)',
      'addr,0,1,uint,big,16',
      'func,1,1,uint,big,16',
      'start,2,2,uint,big,16',
      'count,4,2,uint,big,16',
      'crc,-2,2,hex,little,16',
    ].join('\n'),
  },
  {
    id: 'dlt645',
    text: [
      '# DL/T645-2007 frame header',
      'head,0,1,hex,big,16',
      'addr,1,6,hex,little,16',
      'head2,7,1,hex,big,16',
      'ctrl,8,1,uint,big,16',
      'len,9,1,uint,big,10',
      'cs,-2,1,hex,big,16',
      'tail,-1,1,hex,big,16',
    ].join('\n'),
  },
  {
    id: 'custom',
    text: [
      '# name,offset,length,type,endian,radix',
      '# type: uint | int | hex | ascii | bits',
      'head,0,2,hex,big,16',
      'len,2,1,uint,big,10',
      'cmd,3,1,uint,big,16',
    ].join('\n'),
  },
];

export function presetText(id: string): string {
  return DISSECT_PRESETS.find((p) => p.id === id)?.text || DISSECT_PRESETS[2].text;
}
