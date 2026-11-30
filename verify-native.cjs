// 打包后运行时自检：模拟主进程在 app.asar 内加载串口原生模块。
// 用法：ELECTRON_RUN_AS_NODE=1 <exe> verify-native.cjs <buildDir>
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const buildDir = path.resolve(process.argv[2]);
const asar = path.join(buildDir, 'win-unpacked', 'resources', 'app.asar');
const unpacked = asar + '.unpacked';

console.log('[verify] asar:', asar);
console.log('[verify] asar exists:', fs.existsSync(asar));
console.log('[verify] unpacked exists:', fs.existsSync(unpacked));

let failed = false;
function check(label, fn) {
  try {
    const v = fn();
    console.log('[verify] OK  ', label, v === undefined ? '' : String(v).slice(0, 90));
  } catch (e) {
    failed = true;
    console.log('[verify] FAIL', label, '=>', e && e.message ? e.message.split('\n')[0] : e);
  }
}

// 关键点：load-bindings.js 通过 __dirname 定位 prebuilds，必须能在 asar/unpacked 下找到
const bindingsDir = path.join(asar, 'node_modules', '@serialport', 'bindings-cpp');
check('readdirSync prebuilds (asar path)', () => {
  const list = fs.readdirSync(path.join(bindingsDir, 'prebuilds'));
  return 'dirs=' + list.join(',');
});
check('readdirSync win32-x64 (asar path)', () => {
  const list = fs.readdirSync(path.join(bindingsDir, 'prebuilds', 'win32-x64'));
  return 'files=' + list.join(',');
});
check('require @serialport/bindings-cpp from asar', () => {
  const b = require(path.join(bindingsDir, 'dist', 'index.js'));
  return 'exports=' + Object.keys(b).slice(0, 6).join(',');
});
check('require serialport from asar', () => {
  const sp = require(path.join(asar, 'node_modules', 'serialport'));
  return 'SerialPort=' + typeof sp.SerialPort;
});
check('require mqtt from asar', () => {
  const mqtt = require(path.join(asar, 'node_modules', 'mqtt'));
  return 'connect=' + typeof mqtt.connect;
});
check('node-gyp-build resolves real .node file', () => {
  const ngb = require(path.join(asar, 'node_modules', 'node-gyp-build'));
  const resolved = ngb.resolve(bindingsDir);
  console.log('[verify]      resolved =', resolved);
  if (!/\.node$/.test(resolved) || !fs.existsSync(resolved)) throw new Error('resolved path missing: ' + resolved);
  // 真正把原生二进制加载进来（会校验 ABI / N-API 是否匹配 Electron 45）
  const native = ngb(bindingsDir);
  return 'native exports=' + Object.keys(native).slice(0, 6).join(',');
});
// 发行包内所有可能被 node-gyp-build 选中的 .node 都必须是「补了 RI」的那一版，
// 否则信号线面板里 RI 永远显示不支持（build/Release 优先级高于 prebuilds）。
check('RI-enabled bindings binary shipped', () => {
  const asset = path.join(__dirname, 'native', 'win32-x64', 'node.napi.node');
  const base = path.join(unpacked, 'node_modules', '@serialport', 'bindings-cpp');
  const candidates = [
    path.join(base, 'build', 'Release', 'bindings.node'),
    path.join(base, 'prebuilds', 'win32-x64', 'node.napi.node'),
  ];
  if (!fs.existsSync(asset)) throw new Error('missing asset: native/win32-x64/node.napi.node');
  const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  const a = sha(asset);
  const packed = candidates.filter((p) => fs.existsSync(p));
  if (packed.length === 0) throw new Error('no packed .node found: ' + candidates.join(', '));
  for (const p of packed) {
    if (sha(p) !== a) throw new Error('packed bindings differ from RI-enabled asset: ' + p);
  }
  return `${packed.length} path(s), sha256=${a.slice(0, 16)}`;
});
check('require dist-electron/main.js module graph (without launching)', () => {
  // 仅验证语法与 CommonJS 可解析，不执行 app 启动
  const src = fs.readFileSync(path.join(asar, 'dist-electron', 'main.js'), 'utf8');
  new (require('node:vm').Script)(src, { filename: 'main.js' });
  return 'syntax ok, bytes=' + src.length;
});

console.log(failed ? '[verify] RESULT: FAILED' : '[verify] RESULT: PASSED');
process.exit(failed ? 1 : 0);
