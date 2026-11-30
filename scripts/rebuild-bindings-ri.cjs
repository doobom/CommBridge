/**
 * 重建带 RI 信号线的串口原生模块，并把产物固化到项目内随包分发。
 *
 * 前置条件（仅开发机需要，最终用户不需要）：
 *   - Windows + Visual Studio 2022（MSVC + Windows SDK）
 *   - Python 3（node-gyp 依赖）
 *   - 可访问 nodejs.org 下载 headers（首次构建）
 *
 * 产物：native/win32-x64/node.napi.node
 * 打包时由 scripts/afterPack.cjs 覆盖 app.asar.unpacked 内的同名文件。
 * 这样 CI / 其它机器只要 npm ci 再打包即可，无需重新编译原生模块。
 *
 * 用法：node scripts/rebuild-bindings-ri.cjs
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const bindings = path.join(root, 'node_modules', '@serialport', 'bindings-cpp');
const gypCli = path.join(root, 'node_modules', 'node-gyp', 'bin', 'node-gyp.js');
const built = path.join(bindings, 'build', 'Release', 'bindings.node');
const assetDir = path.join(root, 'native', 'win32-x64');
const asset = path.join(assetDir, 'node.napi.node');

function run(file, args, cwd) {
  console.log(`[rebuild-ri] $ ${file} ${args.join(' ')} (cwd=${cwd || root})`);
  execFileSync(file, args, { cwd: cwd || root, stdio: 'inherit', env: process.env });
}

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('[rebuild-ri] 本脚本仅用于在 Windows x64 上生成随包分发的预编译模块');
}
if (!fs.existsSync(gypCli)) throw new Error(`[rebuild-ri] node-gyp not found: ${gypCli}`);

run(process.execPath, [path.join(root, 'scripts', 'patch-bindings-ri.cjs')]);
// 不用 `rebuild`：它内部的 clean 会递归删除 build/，在部分受管开发环境里
// 会被 safe-delete 钩子拦截。configure + build 效果等价且不触发清理。
run(process.execPath, [gypCli, 'configure'], bindings);
run(process.execPath, [gypCli, 'build'], bindings);

if (!fs.existsSync(built)) throw new Error(`[rebuild-ri] build output missing: ${built}`);
fs.mkdirSync(assetDir, { recursive: true });
fs.copyFileSync(built, asset);

// 同时替换本地 prebuild，保证开发态 / 打包态走同一份二进制
const prebuild = path.join(bindings, 'prebuilds', 'win32-x64', 'node.napi.node');
fs.copyFileSync(asset, prebuild);

const size = fs.statSync(asset).size;
console.log(`[rebuild-ri] OK  ${path.relative(root, asset)} = ${(size / 1024).toFixed(1)} KB`);
console.log('[rebuild-ri] prebuild replaced:', path.relative(root, prebuild));
