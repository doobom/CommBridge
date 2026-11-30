// 手动补齐 electron-builder 在复用(--pd)模式下跳过的裁剪：
// electronLanguages 的 locales 清理 + afterPack 钩子（非 win32-x64 prebuild / junk）
const fs = require('fs');
const path = require('path');
const afterPack = require('../scripts/afterPack.cjs');
const dir = path.resolve(process.argv[2]);
const locales = path.join(dir, 'locales');
const KEEP = new Set(['en-US.pak', 'zh-CN.pak']);
let dropped = [];
if (fs.existsSync(locales)) {
  for (const f of fs.readdirSync(locales)) {
    if (KEEP.has(f)) continue;
    fs.rmSync(path.join(locales, f), { recursive: true, force: true });
    dropped.push(f);
  }
}
console.log('dropped locales:', dropped.join(', ') || 'none');
afterPack({ appOutDir: dir }).then(() => {
  console.log('remaining locales:', fs.readdirSync(locales).join(', '));
  console.log('remaining prebuilds:', fs.readdirSync(path.join(dir, 'resources/app.asar.unpacked/node_modules/@serialport/bindings-cpp/prebuilds')).join(', '));
});
