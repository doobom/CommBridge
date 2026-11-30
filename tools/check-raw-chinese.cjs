// 粗检：JSX 文本节点里残留的中文（未包 t() 的可见文案）
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..');
const files = [];
function walk(d){for(const n of fs.readdirSync(d)){const p=path.join(d,n),s=fs.statSync(p);if(s.isDirectory())walk(p);else if(/\.tsx$/.test(n))files.push(p);}}
walk(path.join(root,'src'));
let total=0;
for(const f of files){
  const lines=fs.readFileSync(f,'utf8').split(/\r?\n/);
  for(let i=0;i<lines.length;i++){
    let s=lines[i].replace(/\/\/.*$/,'').replace(/\/\*.*?\*\//g,'');
    s=s.replace(/'(?:\\.|[^'\\])*'/g,"''").replace(/"(?:\\.|[^"\\])*"/g,'""').replace(/`(?:\\.|[^`\\])*`/g,'``');
    if(/[\u4e00-\u9fa5]/.test(s)){ console.log(path.relative(root,f)+':'+(i+1)+': '+lines[i].trim().slice(0,140)); total++; }
  }
}
console.log('suspect lines:',total);
