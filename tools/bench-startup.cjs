/**
 * 便携版冷启动基准测试（可重复、无需人工看表）。
 *
 * 原理：NSIS portable 会把全部命令行参数透传给内部 Electron。
 * Electron 收到 --version 后会立刻打印版本并退出，不会创建窗口。
 * 因此「启动器进程从拉起到退出」的耗时 ≈ 解压 + 内部 exe 启动 + 清理耗时，
 * 正好是便携版每次打开都要付出的固定成本。
 *
 * 用法：
 *   node tools/bench-startup.cjs "build-win12/CommBridge-Portable-1.9.0.exe" [次数]
 */
const { spawnSync } = require('child_process');
const path = require('path');

const exe = path.resolve(process.argv[2] || '');
const runs = Math.max(1, Math.min(5, Number(process.argv[3] || 2)));

if (!exe) {
  console.error('usage: node tools/bench-startup.cjs <portable.exe> [runs]');
  process.exit(2);
}

const samples = [];
for (let i = 0; i < runs; i++) {
  const t0 = Date.now();
  const r = spawnSync(exe, ['--version'], {
    stdio: 'ignore',
    windowsHide: true,
    timeout: 180000,
  });
  const ms = Date.now() - t0;
  samples.push(ms);
  console.log(
    `run${i + 1}: ${ms} ms | status=${r.status} | ${r.error ? r.error.message : 'ok'}`
  );
}

const avg = Math.round(samples.reduce((a, b) => a + b, 0) / samples.length);
console.log(`AVG: ${avg} ms (${(avg / 1000).toFixed(2)} s)`);
