// 生成 build/icon.ico（256x256，BGRA，纯 Node，无外部依赖）
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const W = 256;
const H = 256;

// 生成 BGRA 像素（底向上）
const px = Buffer.alloc(W * H * 4);
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    const nx = x / (W - 1);
    const ny = y / (H - 1);
    // 圆角矩形外形：超出圆角区域透明
    const margin = 18;
    const radius = 46;
    let inside = x >= margin && x < W - margin && y >= margin && y < H - margin;
    // 四角圆角裁剪
    const corners = [
      [margin, margin],
      [W - margin, margin],
      [margin, H - margin],
      [W - margin, H - margin],
    ];
    for (const [cx, cy] of corners) {
      const dx = x - cx;
      const dy = y - cy;
      // 该角所属象限
      const inX = (cx < W / 2 && dx < 0) || (cx > W / 2 && dx > 0);
      const inY = (cy < H / 2 && dy < 0) || (cy > H / 2 && dy > 0);
      if (inX && inY) {
        if (Math.hypot(dx, dy) > radius) inside = false;
      }
    }
    if (!inside) {
      px[i] = 0; px[i + 1] = 0; px[i + 2] = 0; px[i + 3] = 0;
      continue;
    }
    // 渐变：蓝(#4ea1ff) -> 青(#34d399)
    const t = ny;
    const r = Math.round(0x4e + (0x34 - 0x4e) * t);
    const g = Math.round(0xa1 + (0xd3 - 0xa1) * t);
    const b = Math.round(0xff + (0x99 - 0xff) * t);
    px[i] = b; px[i + 1] = g; px[i + 2] = r; px[i + 3] = 255;
  }
}

// 中心绘制一个简化的"插头"白色图形（用 alpha 异或）
function drawPlug() {
  const cx = W / 2, cy = H / 2;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      if (px[i + 3] === 0) continue;
      // 主体矩形
      const inBody = Math.abs(x - cx) < 34 && y > cy - 6 && y < cy + 46;
      // 两个插脚
      const prong = (Math.abs(x - (cx - 16)) < 6 || Math.abs(x - (cx + 16)) < 6) && y > cy - 52 && y < cy - 6;
      // 下半圆连接
      const neck = Math.abs(x - cx) < 18 && y >= cy - 8 && y < cy + 2;
      if (inBody || prong || neck) {
        px[i] = 255; px[i + 1] = 255; px[i + 2] = 255; // white, keep alpha
      }
    }
  }
}
drawPlug();

// 组装 ICO
const dibHeaderSize = 40;
const imageSize = W * H * 4; // XOR
const andMaskSize = Math.ceil(W / 32) * 4 * H; // AND mask (每行 4 字节对齐)
const heightField = H * 2; // XOR+AND
const pixelData = Buffer.alloc(imageSize + andMaskSize); // AND 全 0
px.copy(pixelData, 0);

const bitmapInfo = Buffer.alloc(40);
bitmapInfo.writeUInt32LE(dibHeaderSize, 0);
bitmapInfo.writeInt32LE(W, 4);
bitmapInfo.writeInt32LE(heightField, 8);
bitmapInfo.writeUInt16LE(1, 12);
bitmapInfo.writeUInt16LE(32, 14);
bitmapInfo.writeUInt32LE(0, 16); // BI_RGB
bitmapInfo.writeUInt32LE(imageSize + andMaskSize, 20);
bitmapInfo.writeUInt32LE(0, 24);
bitmapInfo.writeUInt32LE(0, 28);
bitmapInfo.writeUInt32LE(0, 32);
bitmapInfo.writeUInt32LE(0, 36);

const imageOffset = 6 + 16; // ICONDIR + 1 ICONDIRENTRY
const bytesInRes = dibHeaderSize + pixelData.length;

const dir = Buffer.alloc(6);
dir.writeUInt16LE(0, 0);
dir.writeUInt16LE(1, 2);
dir.writeUInt16LE(1, 4);

const entry = Buffer.alloc(16);
entry.writeUInt8(W === 256 ? 0 : W, 0); // 0 表示 256
entry.writeUInt8(H === 256 ? 0 : H, 1);
entry.writeUInt8(0, 2); // color count
entry.writeUInt8(0, 3); // reserved
entry.writeUInt16LE(1, 4); // planes
entry.writeUInt16LE(32, 6); // bit count
entry.writeUInt32LE(bytesInRes, 8);
entry.writeUInt32LE(imageOffset, 12);

const ico = Buffer.concat([dir, entry, bitmapInfo, pixelData]);
const outDir = join(__dirname, '..', 'build');
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'icon.ico'), ico);
console.log('wrote build/icon.ico', ico.length, 'bytes');
