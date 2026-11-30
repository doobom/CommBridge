// 增量补译辅助：把「旧字典 + 本轮新增译文」按当前 key 顺序重新拼成 tools/en-lines.txt。
// 之后照常运行 node tools/gen-en.cjs 生成 src/i18n/en.ts。
// 好处：新增中文文案后不必手工重排已有 438+ 行译文，也不会因排序变化而错行。
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

const keys = JSON.parse(read('tools/i18n-keys.json'));
const pending = JSON.parse(read('tools/en-pending.json'));
const extra = read('tools/en-extra-lines.txt').split(/\r?\n/);
if (extra[extra.length - 1] === '') extra.pop();
if (extra.length !== pending.length) {
  throw new Error(`en-extra-lines.txt has ${extra.length} lines but en-pending.json has ${pending.length} keys`);
}

const enSrc = read('src/i18n/en.ts');
const oldEN = new Map();
for (const m of enSrc.matchAll(/^  ("(?:\\.|[^"\\])*"): ("(?:\\.|[^"\\])*"),$/gm)) {
  try { oldEN.set(JSON.parse(m[1]), JSON.parse(m[2])); } catch { /* skip */ }
}
const extraMap = new Map(pending.map((k, i) => [k, extra[i]]));

const ph = (s) => [...s.matchAll(/\{([A-Za-z][A-Za-z0-9_]*)\}/g)].map((x) => x[1]).sort().join(',');
const out = keys.map((k) => {
  const v = oldEN.has(k) ? oldEN.get(k) : extraMap.get(k);
  if (v === undefined) throw new Error(`missing translation for new key: ${JSON.stringify(k)}`);
  if (!v.trim()) throw new Error(`empty translation for ${JSON.stringify(k)}`);
  if (ph(v) !== ph(k)) {
    throw new Error(`placeholder mismatch for ${JSON.stringify(k)}: key=[${ph(k)}] en=[${ph(v)}]`);
  }
  return v;
});

fs.writeFileSync(path.join(root, 'tools/en-lines.txt'), out.join('\n') + '\n', 'utf8');
console.log(`[merge-en] keys=${keys.length} | reused=${keys.filter((k) => oldEN.has(k)).length} | new=${extra.length}`);
console.log('[merge-en] wrote tools/en-lines.txt; now run node tools/gen-en.cjs');
