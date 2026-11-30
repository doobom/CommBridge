const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..');
const files = [];
function walk(dir) {
  for (const n of fs.readdirSync(dir)) {
    const p = path.join(dir, n); const s = fs.statSync(p);
    if (s.isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(n)) files.push(p);
  }
}
walk(path.join(root, 'src')); walk(path.join(root, 'electron'));
const keys = new Set(JSON.parse(fs.readFileSync(path.join(root, 'tools/i18n-keys.json'), 'utf8')));
const re = /(['"])((?:\\.|(?!\1)[^\\])*)\1/g;
for (const f of files) {
  if (f.includes('.test.') || f.endsWith(path.join('i18n','strings.ts'))) continue;
  const text = fs.readFileSync(f, 'utf8');
  let m;
  while ((m = re.exec(text))) {
    let v = m[2];
    try { v = JSON.parse('"' + v.replace(/"/g,'\\"').replace(/\\'/g,"'") + '"'); } catch { continue; }
    if (/[\u4e00-\u9fa5]/.test(v) || /\{[A-Za-z]/.test(v)) keys.add(v);
  }
}
const list = [...keys].sort((a,b)=>a.localeCompare(b,'zh'));
fs.writeFileSync(path.join(root,'tools','i18n-keys.json'), JSON.stringify(list,null,2),'utf8');
console.log('total keys:', list.length);
