// 从零重新收集 i18n key：t()/tr() 静态 key + 源码中全部中文字符串字面量（动态标签/常量）
// 输出 tools/i18n-keys.json（按 zh 排序），供 tools/en-lines.txt 按序翻译、tools/gen-en.cjs 生成字典。
const fs = require('fs'), path = require('path');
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
const keys = new Set();
const callRe = /\b(?:t|tr)\(\s*('(?:\\.|[^'\\\r\n])*'|"(?:\\.|[^"\\\r\n])*")\s*[,)]/g;
const litRe = /(['"])((?:\\.|(?!\1)[^\\\r\n])*)\1/g;
const decodeInner = (inner) => {
  try { return JSON.parse('"' + inner.replace(/"/g, '\\"').replace(/\\'/g, "'") + '"'); }
  catch { return null; }
};
const add = (v) => {
  if (!v) return;
  // 过滤模板字符串 / 代码片段被正则误抓的碎片：不是 t() 的文案 key
  if (v.includes('${') || v.includes('=>') || v.includes('.replace(') || v.includes('`')) return;
  if (/[\u4e00-\u9fa5]/.test(v) || /\{[A-Za-z]/.test(v)) keys.add(v);
};
for (const f of files) {
  const rel = path.relative(root, f).replace(/\\/g, '/');
  if (rel.includes('.test.') || rel === 'src/i18n/strings.ts' || rel === 'src/i18n/en.ts') continue;
  const text = fs.readFileSync(f, 'utf8');
  let m;
  callRe.lastIndex = 0;
  while ((m = callRe.exec(text))) {
    const raw = m[1];
    add(decodeInner(raw.slice(1, -1)));
  }
  for (const line of text.split(/\r?\n/)) {
    const clean = line.replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, '');
    litRe.lastIndex = 0;
    while ((m = litRe.exec(clean))) add(decodeInner(m[2]));
  }
}
const list = [...keys].sort((a, b) => a.localeCompare(b, 'zh'));
fs.writeFileSync(path.join(root, 'tools/i18n-keys.json'), JSON.stringify(list, null, 2), 'utf8');
console.log('collected', list.length, 'keys from', files.length, 'files');
