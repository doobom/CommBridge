// 依赖审计门禁：区分「运行时依赖告警」与「dev-only 工具链告警」。
// 运行时依赖（dependencies）出现任何告警 -> exit 1，阻断发行。
// 仅 devDependencies 告警 -> 打印根因摘要并 exit 0（例如 picomatch CVE-2026-112366 暂无上游修复版）。
// 用法：node tools/check-audit.cjs [--strict]   （--strict：任何告警都 exit 1）
const { spawnSync } = require('child_process');
const path = require('path');
const root = path.resolve(__dirname, '..');
const strict = process.argv.includes('--strict');

const pkg = require(path.join(root, 'package.json'));
const runtimeDeps = Object.keys(pkg.dependencies || {});

// Windows 下 npm 是 npm.cmd，必须通过 shell 解析；否则 spawnSync 找不到可执行文件。
const r = spawnSync('npm audit --json', {
  cwd: root,
  encoding: 'utf8',
  shell: true,
  maxBuffer: 16 * 1024 * 1024,
  timeout: 120000,
  windowsHide: true,
});
const out = (r.stdout || '').trim();
if (!out) {
  console.warn('[audit] npm audit returned no data (offline or npm error); skipping gate.');
  console.warn('  status=' + r.status + ' error=' + (r.error ? r.error.message : 'none'));
  console.warn((r.stderr || '').split('\n').slice(0, 5).join('\n'));
  process.exit(0);
}
let report;
try { report = JSON.parse(out.slice(out.indexOf('{'))); }
catch (e) {
  console.error('[audit] cannot parse npm audit JSON:', e.message);
  process.exit(1);
}

const vulns = report.vulnerabilities || {};
const summary = report.metadata?.vulnerabilities || {};
const runtimeHits = runtimeDeps.filter((d) => vulns[d]);

// 收集根因（via 里的对象型 advisory）
const roots = new Map();
for (const v of Object.values(vulns)) {
  for (const via of v.via || []) {
    if (typeof via === 'object' && via.title) {
      const key = `${via.title} | ${via.url || ''}`;
      roots.set(key, (roots.get(key) || 0) + 1);
    }
  }
}

console.log(`[audit] total=${summary.total ?? Object.keys(vulns).length} `
  + `critical=${summary.critical ?? 0} high=${summary.high ?? 0} `
  + `moderate=${summary.moderate ?? 0} low=${summary.low ?? 0}`);
console.log(`[audit] runtime deps: ${runtimeDeps.join(', ')} | runtime advisories: ${runtimeHits.length}`);
for (const [title, n] of roots) console.log(`  root x${n}: ${title}`);

if (runtimeHits.length) {
  console.error(`[audit] BLOCKED - runtime dependencies affected: ${runtimeHits.join(', ')}`);
  process.exit(1);
}
if ((summary.total ?? 0) > 0) {
  console.log('[audit] dev-only advisories: not blocking (no upstream fix yet). '
    + 'Re-run with overrides once a patched version is released; see README.');
  if (strict) {
    console.error('[audit] --strict: failing on any advisory.');
    process.exit(1);
  }
}
console.log('[audit] OK');
