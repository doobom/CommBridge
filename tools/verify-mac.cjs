// macOS 发行产物自检：在上传 / 发布前确认 dmg 与 app bundle 没有静默退化。
// 用法：node tools/verify-mac.cjs [输出目录]   默认 dist-mac
//
// 检查：x64 / arm64 两个架构的 dmg 均存在、体积合理且 UDIF trailer 完整；
//       app bundle 的 Info.plist 版本与 package.json 一致，可执行文件 / app.asar / icns 齐全；
//       app.asar.unpacked 内只含 darwin 串口原生模块，不混入其它平台或 Windows 专用 RI 补丁。
// 任一 FAIL -> exit 1（供 CI 与人工验收使用）。
//
// 背景：dmg.artifactName 曾固定为 CommBridge-${version}.${ext}，x64 与 arm64 两个架构
// 写入同一文件，后者覆盖前者，导致发布包只剩一个架构。因此本脚本强制校验架构后缀。
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const dir = path.resolve(process.argv[2] || path.join(root, 'dist-mac'));
const version = require(path.join(root, 'package.json')).version;
const results = [];
const add = (name, ok, detail) => results.push({ name, ok: !!ok, detail: String(detail) });
const mb = (n) => (n / 1048576).toFixed(1) + ' MB';

function listFiles(dirPath, re) {
  if (!fs.existsSync(dirPath)) return [];
  return fs.readdirSync(dirPath)
    .filter((n) => re.test(n))
    .map((n) => path.join(dirPath, n));
}

/** 递归收集文件，返回相对 rootDir 且统一用 / 分隔的路径，便于跨平台比对。 */
function collectFiles(rootDir, filter) {
  const out = [];
  const stack = [rootDir];
  while (stack.length) {
    const cur = stack.pop();
    if (!fs.existsSync(cur)) continue;
    for (const e of fs.readdirSync(cur, { withFileTypes: true })) {
      const p = path.join(cur, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.isFile() && filter(p)) out.push(path.relative(rootDir, p).split(path.sep).join('/'));
    }
  }
  return out;
}

// ---- 输出目录 ----
add('output dir', fs.existsSync(dir), fs.existsSync(dir) ? dir : `missing: ${dir}`);

// ---- 两个架构的 dmg ----
const dmgs = listFiles(dir, /^CommBridge-.*\.dmg$/);
for (const arch of ['x64', 'arm64']) {
  const f = dmgs.find((p) => path.basename(p).endsWith(`-${arch}.dmg`));
  if (!f) {
    add(`dmg ${arch}`, false, 'missing');
    continue;
  }
  const size = fs.statSync(f).size;
  let trailer = false;
  if (size >= 512) {
    const fd = fs.openSync(f, 'r');
    const tail = Buffer.alloc(512);
    fs.readSync(fd, tail, 0, 512, size - 512);
    fs.closeSync(fd);
    // UDIF (DMG) 的最后 512 字节是 koly trailer
    trailer = tail.subarray(0, 4).toString('latin1') === 'koly';
  }
  add(`dmg ${arch}`, size > 50 * 1048576 && trailer,
    `${path.basename(f)} = ${mb(size)} | UDIF trailer ${trailer ? 'ok' : 'missing'}`);
}
add('arch-distinct names',
  dmgs.length >= 2 && dmgs.every((p) => /-(x64|arm64)\.dmg$/.test(path.basename(p))),
  `${dmgs.length} dmg(s): ${dmgs.map((p) => path.basename(p)).join(', ') || 'none'}`);

// ---- app bundles：electron-builder 输出 mac/ 与 mac-arm64/ ----
const bundles = fs.existsSync(dir)
  ? fs.readdirSync(dir)
    .filter((n) => /^mac(-arm64)?$/.test(n))
    .map((n) => path.join(dir, n, 'CommBridge.app'))
    .filter((p) => fs.existsSync(p))
  : [];
add('app bundles', bundles.length >= 2, `${bundles.length} bundle(s)`);

for (const app of bundles) {
  const label = path.basename(path.dirname(app));
  const contents = path.join(app, 'Contents');
  const resources = path.join(contents, 'Resources');

  // Info.plist：XML 文本与 binary plist 两种格式都要识别
  const plistPath = path.join(contents, 'Info.plist');
  if (!fs.existsSync(plistPath)) {
    add(`${label} plist version`, false, 'Info.plist missing');
  } else {
    const buf = fs.readFileSync(plistPath);
    let ok;
    let detail;
    if (buf.subarray(0, 200).includes(Buffer.from('<?xml'))) {
      const m = buf.toString('utf8')
        .match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/);
      detail = m ? `CFBundleShortVersionString=${m[1]}` : 'CFBundleShortVersionString missing';
      ok = !!m && m[1] === version;
    } else {
      ok = buf.includes(Buffer.from(version));
      detail = ok ? `binary plist contains ${version}` : `binary plist lacks ${version}`;
    }
    add(`${label} plist version`, ok, detail);
  }

  const exe = path.join(contents, 'MacOS', 'CommBridge');
  add(`${label} executable`, fs.existsSync(exe), fs.existsSync(exe) ? 'CommBridge' : 'missing');

  const asar = path.join(resources, 'app.asar');
  const asarSize = fs.existsSync(asar) ? fs.statSync(asar).size : 0;
  add(`${label} app.asar`, asarSize > 1048576, mb(asarSize));

  const icons = fs.existsSync(resources)
    ? fs.readdirSync(resources).filter((n) => n.endsWith('.icns'))
    : [];
  add(`${label} icon.icns`, icons.length > 0, icons.join(', ') || 'missing');

  // 原生模块：asarUnpack: ["**/*.node"] 保证 .node 一定在 app.asar.unpacked 内
  const unpacked = path.join(resources, 'app.asar.unpacked');
  const nodeFiles = collectFiles(unpacked, (p) => p.endsWith('.node'));
  const foreign = nodeFiles.filter((p) => /(win32|linux|android)-/.test(p));
  const winPatch = nodeFiles.filter((p) => /build\/Release\/bindings\.node$/.test(p));
  const darwin = nodeFiles.filter((p) => /darwin/.test(p));
  add(`${label} native modules`,
    nodeFiles.length > 0 && darwin.length > 0 && foreign.length === 0 && winPatch.length === 0,
    `${nodeFiles.length} .node | darwin=${darwin.length} | foreign=${foreign.length} | win-patch=${winPatch.length}`);
}

// ---- 输出 ----
console.log(`[verify-mac] ${dir}`);
let failed = 0;
for (const r of results) {
  console.log(`  ${r.ok ? 'OK  ' : 'FAIL'}  ${r.name.padEnd(26)} ${r.detail}`);
  if (!r.ok) failed++;
}
console.log(`[verify-mac] RESULT: ${failed ? `FAILED (${failed})` : 'PASSED'}`);
if (failed) process.exitCode = 1;
