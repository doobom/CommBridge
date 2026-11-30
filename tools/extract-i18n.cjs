// 扫描 src/** 与 electron/** 里的 t('...') / tr('...') / translate('...') 静态 key
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const files = [];
function walk(dir) {
  for (const n of fs.readdirSync(dir)) {
    const p = path.join(dir, n);
    const s = fs.statSync(p);
    if (s.isDirectory()) {
      if (n === 'node_modules' || n === 'dist' || n.startsWith('build-win')) continue;
      walk(p);
    } else if (/\.(ts|tsx)$/.test(n)) files.push(p);
  }
}
walk(path.join(root, 'src'));
walk(path.join(root, 'electron'));
const keys = new Set();
const re = /\b(?:t|tr)\(\s*('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")\s*[,)]/g;
for (const f of files) {
  const text = fs.readFileSync(f, 'utf8');
  let m;
  while ((m = re.exec(text))) {
    const raw = m[1];
    let val;
    try { val = JSON.parse(raw.startsWith("'") ? '"' + raw.slice(1, -1).replace(/"/g, '\\"').replace(/\\'/g, "'") + '"' : raw); }
    catch { val = raw.slice(1, -1); }
    if (/[\u4e00-\u9fa5]/.test(val) || /\{[A-Za-z]/.test(val)) keys.add(val);
  }
}
const list = [...keys].sort((a, b) => a.localeCompare(b, 'zh'));
fs.writeFileSync(path.join(root, 'tools', 'i18n-keys.json'), JSON.stringify(list, null, 2), 'utf8');
console.log('files:', files.length, 'unique keys:', list.length);
