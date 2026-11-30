// 发行产物自检：在上传 / 交付前确认没有静默回退。
// 用法：node tools/verify-dist.cjs [输出目录]   默认 release/win
// 检查：三个分发产物存在且完整、zip EOCD、7 尺寸图标、主 exe 版本元数据、
//       locales 裁剪、prebuild 裁剪、app.asar / unpacked 体积。
// 任一 FAIL -> exit 1（供 CI 与 npm run verify:dist 使用）。
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const dir = path.resolve(process.argv[2] || path.join(root, 'release/win'));
const results = [];
const add = (name, ok, detail) => results.push({ name, ok: !!ok, detail: String(detail) });
const mb = (n) => (n / 1048576).toFixed(1) + ' MB';
const findOne = (re) => {
  if (!fs.existsSync(dir)) return null;
  const n = fs.readdirSync(dir).find((x) => re.test(x));
  return n ? path.join(dir, n) : null;
};

if (!fs.existsSync(dir)) {
  add('output dir', false, `missing: ${dir}`);
} else {
  add('output dir', true, dir);
}

// ---- ICO 尺寸表 ----
const icoPath = path.join(root, 'build/icon.ico');
let iconImages = [];
if (fs.existsSync(icoPath)) {
  const ico = fs.readFileSync(icoPath);
  const count = ico.readUInt16LE(4);
  for (let i = 0; i < count; i++) {
    const o = 6 + i * 16;
    const size = ico.readUInt32LE(o + 8);
    const off = ico.readUInt32LE(o + 12);
    iconImages.push({ w: ico[o] || 256, data: ico.subarray(off, off + size) });
  }
}
add('icon.ico sizes', iconImages.length >= 7, `${iconImages.length} sizes`);
const iconHits = (file) => {
  if (!file || !fs.existsSync(file)) return 0;
  const b = fs.readFileSync(file);
  return iconImages.filter((im) => b.includes(im.data)).length;
};

// ---- 三个分发产物 ----
const setup = findOne(/^CommBridge-Setup-.*\.exe$/);
const portable = findOne(/^CommBridge-Portable-.*\.exe$/);
const zip = findOne(/^CommBridge-.*-win-x64\.zip$/);
for (const [label, f] of [['Setup exe', setup], ['Portable exe', portable], ['Zip archive', zip]]) {
  if (!f) { add(label, false, 'missing'); continue; }
  const size = fs.statSync(f).size;
  add(label, size > 50 * 1048576, `${path.basename(f)} = ${mb(size)}`);
}

if (zip) {
  const s = fs.statSync(zip).size;
  const fd = fs.openSync(zip, 'r');
  const len = Math.min(65557, s);
  const tail = Buffer.alloc(len);
  fs.readSync(fd, tail, 0, len, s - len);
  fs.closeSync(fd);
  add('zip EOCD', tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])) >= 0,
    'end-of-central-directory signature');
}
for (const [label, f] of [['Setup icon', setup], ['Portable icon', portable]]) {
  const hits = iconHits(f);
  add(label, hits === iconImages.length && iconImages.length > 0, `${hits}/${iconImages.length} sizes`);
}

// ---- win-unpacked ----
const unpackedDir = path.join(dir, 'win-unpacked');
const mainExe = path.join(unpackedDir, 'CommBridge.exe');
if (!fs.existsSync(mainExe)) {
  add('main exe', false, `missing: ${mainExe}`);
} else {
  const b = fs.readFileSync(mainExe);
  add('main exe', b.length > 100 * 1048576, mb(b.length));
  const hits = iconImages.filter((im) => b.includes(im.data)).length;
  add('main exe icon', hits === iconImages.length && iconImages.length > 0, `${hits}/${iconImages.length} sizes`);

  // VS_VERSION_INFO 里的 ProductName 是 UTF-16LE 键，值在其后的同一资源块中
  const key = Buffer.from('ProductName', 'utf16le');
  const good = Buffer.from('CommBridge', 'utf16le');
  let idx = b.indexOf(key);
  let branded = false;
  while (idx >= 0) {
    if (b.subarray(idx, idx + 512).includes(good)) { branded = true; break; }
    idx = b.indexOf(key, idx + 1);
  }
  add('main exe ProductName', branded, 'rcedit branding applied (not bare Electron)');
}

const localesDir = path.join(unpackedDir, 'locales');
if (fs.existsSync(localesDir)) {
  const names = fs.readdirSync(localesDir).sort();
  add('locales pruned', names.length === 2 && names.includes('en-US.pak') && names.includes('zh-CN.pak'),
    names.join(', ') || '(empty)');
} else add('locales pruned', false, 'missing locales dir');

const asar = path.join(unpackedDir, 'resources/app.asar');
if (fs.existsSync(asar)) {
  const size = fs.statSync(asar).size;
  add('app.asar size', size < 8 * 1048576, mb(size));
} else add('app.asar size', false, 'missing app.asar');

const prebuilds = path.join(unpackedDir, 'resources/app.asar.unpacked/node_modules/@serialport/bindings-cpp/prebuilds');
if (fs.existsSync(prebuilds)) {
  const names = fs.readdirSync(prebuilds).sort();
  add('prebuilds pruned', names.length === 1 && names[0] === 'win32-x64', names.join(', ') || '(empty)');
} else add('prebuilds pruned', false, 'missing prebuilds dir');

const unpackedDirSize = (d) => {
  let total = 0;
  const stack = [d];
  while (stack.length) {
    const cur = stack.pop();
    if (!fs.existsSync(cur)) continue;
    for (const e of fs.readdirSync(cur, { withFileTypes: true })) {
      const p = path.join(cur, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.isFile()) total += fs.statSync(p).size;
    }
  }
  return total;
};
const asarUnpacked = path.join(unpackedDir, 'resources/app.asar.unpacked');
add('app.asar.unpacked size', fs.existsSync(asarUnpacked) && unpackedDirSize(asarUnpacked) < 1048576,
  fs.existsSync(asarUnpacked) ? mb(unpackedDirSize(asarUnpacked)) : 'missing');

// ---- 输出 ----
console.log(`[verify-dist] ${dir}`);
let failed = 0;
for (const r of results) {
  console.log(`  ${r.ok ? 'OK  ' : 'FAIL'}  ${r.name.padEnd(26)} ${r.detail}`);
  if (!r.ok) failed++;
}
console.log(`[verify-dist] RESULT: ${failed ? `FAILED (${failed})` : 'PASSED'}`);
if (failed) process.exitCode = 1;
