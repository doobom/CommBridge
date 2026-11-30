// 常用校验与哈希计算

export type ChecksumAlgo =
  | 'sum8'
  | 'xor'
  | 'crc8'
  | 'crc8-maxim'
  | 'crc16'
  | 'crc16-modbus'
  | 'crc16-ccitt'
  | 'crc32';

function sum8(buf: Uint8Array): number {
  let s = 0;
  for (const b of buf) s = (s + b) & 0xff;
  return s;
}

function xor8(buf: Uint8Array): number {
  let x = 0;
  for (const b of buf) x ^= b;
  return x;
}

function crc8(buf: Uint8Array, poly: number, init: number, refin: boolean, refout: boolean, xorout: number): number {
  let crc = init & 0xff;
  const table: number[] = [];
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 0x80 ? (c << 1) ^ poly : c << 1;
      c &= 0xff;
    }
    table[i] = c;
  }
  for (const b of buf) {
    const idx = refin ? reflect8(b) : b;
    crc = table[(crc ^ idx) & 0xff] & 0xff;
  }
  if (refout) crc = reflect8(crc);
  return (crc ^ xorout) & 0xff;
}

function reflect8(x: number): number {
  let r = 0;
  for (let i = 0; i < 8; i++) r = (r << 1) | ((x >> i) & 1);
  return r & 0xff;
}

function crc16(buf: Uint8Array, poly: number, init: number, refin: boolean, refout: boolean, xorout: number): number {
  let crc = init & 0xffff;
  for (const b of buf) {
    let byte = b;
    if (refin) byte = reflect8(byte);
    crc ^= byte << 8;
    crc &= 0xffff;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? (crc << 1) ^ poly : crc << 1;
      crc &= 0xffff;
    }
  }
  if (refout) crc = reflect16(crc);
  return (crc ^ xorout) & 0xffff;
}

function reflect16(x: number): number {
  let r = 0;
  for (let i = 0; i < 16; i++) r = (r << 1) | ((x >> i) & 1);
  return r & 0xffff;
}

function crc32(buf: Uint8Array): number {
  let crc = 0xffffffff;
  for (const b of buf) {
    crc ^= b;
    for (let i = 0; i < 8; i++) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function computeChecksum(algo: ChecksumAlgo, buf: Uint8Array): number {
  switch (algo) {
    case 'sum8': return sum8(buf);
    case 'xor': return xor8(buf);
    case 'crc8': return crc8(buf, 0x07, 0x00, false, false, 0x00);
    case 'crc8-maxim': return crc8(buf, 0x31, 0x00, true, true, 0x00);
    case 'crc16': return crc16(buf, 0x8005, 0x0000, true, true, 0x0000);
    case 'crc16-modbus': return crc16(buf, 0x8005, 0xffff, true, true, 0x0000);
    case 'crc16-ccitt': return crc16(buf, 0x1021, 0xffff, false, false, 0x0000);
    case 'crc32': return crc32(buf);
    default: return 0;
  }
}

// 动态校验字段所用的算法名（大小写/连字符不敏感）
const ALGO_ALIASES: Record<string, ChecksumAlgo> = {
  SUM8: 'sum8',
  XOR: 'xor',
  CRC8: 'crc8',
  CRC8_MAXIM: 'crc8-maxim',
  CRC16: 'crc16',
  CRC16_MODBUS: 'crc16-modbus',
  CRC16_CCITT: 'crc16-ccitt',
  CRC32: 'crc32',
};

/** 按名称计算校验（用于发送框 \[...] 动态字段）；不支持的名称返回 null */
export function computeChecksumByName(name: string, buf: Uint8Array): number | null {
  const key = name.toUpperCase().replace(/-/g, '_');
  const algo = ALGO_ALIASES[key];
  if (!algo) return null;
  return computeChecksum(algo, buf);
}

export const CHECKSUM_ALGOS: { value: ChecksumAlgo; label: string }[] = [
  { value: 'sum8', label: 'SUM8（累加和）' },
  { value: 'xor', label: 'XOR（异或）' },
  { value: 'crc8', label: 'CRC8' },
  { value: 'crc8-maxim', label: 'CRC8-MAXIM（1-Wire）' },
  { value: 'crc16', label: 'CRC16' },
  { value: 'crc16-modbus', label: 'CRC16-MODBUS' },
  { value: 'crc16-ccitt', label: 'CRC16-CCITT' },
  { value: 'crc32', label: 'CRC32' },
];

export function checksumToHex(value: number, algo: ChecksumAlgo): string {
  const width = algo === 'crc32' ? 8 : algo.startsWith('crc16') || algo === 'crc16-modbus' || algo === 'crc16-ccitt' ? 4 : 2;
  return value.toString(16).padStart(width, '0').toUpperCase();
}
