/**
 * CommBridge Logo 生成器（零依赖，纯 Node）
 *
 * 设计：「双通道数据桥」
 *  - 深色圆角方形底 + 对角渐变，代表设备/应用容器
 *  - 左右两根浅色竖条 = 串口端与网络端（两个端口）
 *  - 上方蓝色右箭头 = TX 发送；下方青绿左箭头 = RX 接收
 *  - 配色与界面 --accent / --tx / --rx 一致，16px 小尺寸仍可辨识
 *
 * 输出：
 *   build/icon-source.svg   矢量源文件
 *   public/logo.svg         前端 / favicon 用
 *   build/icon.png          512x512 PNG（macOS / 窗口图标）
 *   build/icon.ico          16/24/32/48/64/128/256 多尺寸 ICO（Windows）
 *
 * 用法：node tools/gen-logo.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SIZE = 512; // 设计画布

// ── 几何（与 SVG 共用同一组常量）────────────────────────────────────
const BG = { x: 10, y: 10, w: 492, h: 492, r: 112 };
const PORT_L = { x: 97, y: 174, w: 36, h: 164, r: 14 };
const PORT_R = { x: 379, y: 174, w: 36, h: 164, r: 14 };
const ARROW_TX = [[154, 212], [315, 212], [315, 192], [358, 223], [315, 253], [315, 233], [154, 233]];
const ARROW_RX = [[358, 279], [197, 279], [197, 259], [154, 289], [197, 320], [197, 299], [358, 299]];

const C_BG_A = [13, 35, 64];   // 左上 #0D2340
const C_BG_B = [27, 95, 168];  // 右下 #1B5FA8
const C_EDGE = [78, 161, 255]; // 描边蓝
const C_PORT = [234, 243, 255];// 端口浅色
const C_TX = [78, 161, 255];   // 蓝
const C_RX = [52, 211, 153];   // 青绿

const lerp = (a, b, t) => a + (b - a) * t;
const mix = (c1, c2, t) => [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t)];

/** 圆角矩形 SDF：<0 表示在内部 */
function sdRoundRect(px, py, r) {
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  const hw = r.w / 2, hh = r.h / 2, rad = r.r;
  const qx = Math.abs(px - cx) - (hw - rad);
  const qy = Math.abs(py - cy) - (hh - rad);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rad;
}

/** 射线法判断点是否在多边形内 */
function inPolygon(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** 返回该采样点的 RGBA（0..255）；图层按 背景→描边→端口→箭头 覆盖 */
function sample(x, y) {
  const d = sdRoundRect(x, y, BG);
  if (d > 0) return [0, 0, 0, 0];

  // 对角渐变 + 中心轻微高光
  const t = Math.min(1, Math.max(0, (x / SIZE + y / SIZE) / 2));
  let c = mix(C_BG_A, C_BG_B, t);
  const glow = Math.max(0, 1 - Math.hypot(x - 220, y - 190) / 420) * 12;
  c = [c[0] + glow, c[1] + glow, c[2] + glow * 1.4];

  // 内描边
  if (d > -6) c = mix(c, C_EDGE, 0.42);

  // 端口竖条
  if (sdRoundRect(x, y, PORT_L) <= 0 || sdRoundRect(x, y, PORT_R) <= 0) c = C_PORT;
  // 双向箭头
  if (inPolygon(x, y, ARROW_TX)) c = C_TX;
  else if (inPolygon(x, y, ARROW_RX)) c = C_RX;

  return [c[0], c[1], c[2], 255];
}

/** 4x4 超采样抗锯齿，渲染指定尺寸的 RGBA 位图 */
function render(size) {
  const scale = SIZE / size;
  const ss = 4;
  const out = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const x = (px + (sx + 0.5) / ss) * scale;
          const y = (py + (sy + 0.5) / ss) * scale;
          const s = sample(x, y);
          r += s[0] * (s[3] / 255);
          g += s[1] * (s[3] / 255);
          b += s[2] * (s[3] / 255);
          a += s[3];
        }
      }
      const n = ss * ss;
      const o = (py * size + px) * 4;
      const alpha = a / n;
      // 预乘还原，避免透明黑边
      const k = alpha > 0 ? 255 / a : 0;
      out[o] = Math.min(255, Math.round(r * k));
      out[o + 1] = Math.min(255, Math.round(g * k));
      out[o + 2] = Math.min(255, Math.round(b * k));
      out[o + 3] = Math.round(alpha);
    }
  }
  return out;
}

// ── PNG 编码（手写 chunk + CRC32）──────────────────────────────────
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function encodePNG(size, rgba) {
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** 组装 ICO（PNG 条目，Windows Vista+ / electron-builder 均支持） */
function encodeICO(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(entries.length, 4);
  const dir = Buffer.alloc(16 * entries.length);
  let offset = 6 + 16 * entries.length;
  entries.forEach((e, i) => {
    const o = 16 * i;
    dir[o] = e.size >= 256 ? 0 : e.size;      // 0 = 256
    dir[o + 1] = e.size >= 256 ? 0 : e.size;
    dir[o + 2] = 0;                            // palette
    dir[o + 3] = 0;                            // reserved
    dir.writeUInt16LE(1, o + 4);               // planes
    dir.writeUInt16LE(32, o + 6);              // bpp
    dir.writeUInt32LE(e.png.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += e.png.length;
  });
  return Buffer.concat([header, dir, ...entries.map((e) => e.png)]);
}

// ── SVG 源（与位图共用几何）────────────────────────────────────────
const polyToPath = (poly) => 'M' + poly.map((p) => p.join(' ')).join(' L') + ' Z';
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#0D2340"/>
      <stop offset="1" stop-color="#1B5FA8"/>
    </linearGradient>
  </defs>
  <rect x="${BG.x}" y="${BG.y}" width="${BG.w}" height="${BG.h}" rx="${BG.r}" fill="url(#bg)"/>
  <rect x="${BG.x + 3}" y="${BG.y + 3}" width="${BG.w - 6}" height="${BG.h - 6}" rx="${BG.r - 3}" fill="none" stroke="#4EA1FF" stroke-opacity=".42" stroke-width="6"/>
  <rect x="${PORT_L.x}" y="${PORT_L.y}" width="${PORT_L.w}" height="${PORT_L.h}" rx="${PORT_L.r}" fill="#EAF3FF"/>
  <rect x="${PORT_R.x}" y="${PORT_R.y}" width="${PORT_R.w}" height="${PORT_R.h}" rx="${PORT_R.r}" fill="#EAF3FF"/>
  <path d="${polyToPath(ARROW_TX)}" fill="#4EA1FF"/>
  <path d="${polyToPath(ARROW_RX)}" fill="#34D399"/>
</svg>
`;

// ── 输出 ────────────────────────────────────────────────────────────
fs.mkdirSync(path.join(ROOT, 'public'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'build', 'icon-source.svg'), SVG);
fs.writeFileSync(path.join(ROOT, 'public', 'logo.svg'), SVG);

const sizes = [16, 24, 32, 48, 64, 128, 256];
const cache = new Map();
for (const s of sizes) cache.set(s, encodePNG(s, render(s)));

const png512 = encodePNG(512, render(512));
fs.writeFileSync(path.join(ROOT, 'build', 'icon.png'), png512);
fs.writeFileSync(path.join(ROOT, 'public', 'logo.png'), png512);
const ico = encodeICO(sizes.map((s) => ({ size: s, png: cache.get(s) })));
fs.writeFileSync(path.join(ROOT, 'build', 'icon.ico'), ico);
fs.writeFileSync(path.join(ROOT, 'public', 'favicon.ico'), ico); // 渲染端窗口/网页图标

console.log('generated:');
console.log('  build/icon-source.svg  (vector source)');
console.log('  public/logo.svg        (UI / favicon)');
console.log('  build/icon.png         ' + png512.length + ' bytes (512x512)');
console.log('  build/icon.ico         ' + fs.statSync(path.join(ROOT, 'build', 'icon.ico')).size + ' bytes (' + sizes.join('/') + ')');
