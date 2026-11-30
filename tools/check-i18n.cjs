// 构建前置自检：英文字典完整性
//  1) 源码里所有 t('中文') / tr('中文') 的 key 都必须在 EN 里
//  2) 译文非空
//  3) 译文的 {占位符} 必须与中文 key 完全一致（否则插值会丢字段）
// 任一失败 exit 1，供 npm run build 前置调用阻断发行。
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const files = [];
function walk(dir) {
  for (const n of fs.readdirSync(dir)) {
    const p = path.join(dir, n), s = fs.statSync(p);
    if (s.isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(n)) files.push(p);
  }
}
walk(path.join(root, 'src')); walk(path.join(root, 'electron'));

const src = fs.readFileSync(path.join(root, 'src/i18n/en.ts'), 'utf8');
const have = new Map();
for (const m of src.matchAll(/^  ("(?:\\.|[^"\\])*"): ("(?:\\.|[^"\\])*"),$/gm)) {
  try { have.set(JSON.parse(m[1]), JSON.parse(m[2])); } catch { /* skip */ }
}

const used = new Map();
const re = /\b(?:t|tr)\(\s*('(?:\\.|[^'\\\r\n])*'|"(?:\\.|[^"\\\r\n])*")\s*[,)]/g;
for (const f of files) {
  if (f.includes('.test.') || f.endsWith(path.join('i18n', 'en.ts'))) continue;
  const text = fs.readFileSync(f, 'utf8');
  let m;
  while ((m = re.exec(text))) {
    const raw = m[1];
    let v;
    try {
      v = JSON.parse(raw.startsWith("'")
        ? '"' + raw.slice(1, -1).replace(/"/g, '\\"').replace(/\\'/g, "'") + '"'
        : raw);
    } catch { v = raw.slice(1, -1); }
    if (/[\u4e00-\u9fa5]/.test(v)) used.set(v, path.relative(root, f));
  }
}

const ph = (s) => [...s.matchAll(/\{([A-Za-z][A-Za-z0-9_]*)\}/g)].map((x) => x[1]).sort().join(',');
const errors = [];
for (const [k, f] of used) {
  if (!have.has(k)) errors.push(`MISSING  ${JSON.stringify(k)}  <- ${f}`);
}
for (const [k, v] of have) {
  if (!v || !v.trim()) errors.push(`EMPTY    ${JSON.stringify(k)}`);
  if (ph(v) !== ph(k)) errors.push(`PLACEHOLDER  ${JSON.stringify(k)}  key=[${ph(k)}] en=[${ph(v)}]`);
}

const unused = [...have.keys()].filter((k) => !used.has(k) && /[\u4e00-\u9fa5]/.test(k));
console.log(`[i18n] EN entries=${have.size} | t()/tr() Chinese keys=${used.size} | unused dynamic keys=${unused.length} | errors=${errors.length}`);
for (const e of errors) console.log('  ' + e);
if (errors.length) {
  console.error('[i18n] FAILED - fix errors before building. See README i18n section.');
  process.exitCode = 1;
} else {
  console.log('[i18n] OK');
}
