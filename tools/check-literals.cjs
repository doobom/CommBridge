// 找出组件里「中文字符串字面量但没经过 t()/tr()」的位置（可能是漏改的可见文案）
const fs=require('fs'),path=require('path');const root=path.resolve(__dirname,'..');
const files=[];function walk(d){for(const n of fs.readdirSync(d)){const p=path.join(d,n),s=fs.statSync(p);if(s.isDirectory())walk(p);else if(/\.tsx?$/.test(n))files.push(p);}}
walk(path.join(root,'src'));walk(path.join(root,'electron'));
const re=/(['"])((?:\\.|(?!\1)[^\\])*)\1/g;let n=0;
for(const f of files){
  if(f.includes('.test.')||f.endsWith(path.join('i18n','en.ts'))||f.endsWith(path.join('i18n','strings.ts')))continue;
  const text=fs.readFileSync(f,'utf8');const lines=text.split(/\r?\n/);
  for(let li=0;li<lines.length;li++){
    const line=lines[li];if(!/[\u4e00-\u9fa5]/.test(line))continue;
    if(/^\s*(\/\/|\*|\/\*)/.test(line))continue;
    let m,re2=new RegExp(re.source,'g');
    while((m=re2.exec(line))){
      const raw=m[0];const inner=m[2];
      if(!/[\u4e00-\u9fa5]/.test(inner))continue;
      const before=line.slice(Math.max(0,m.index-4),m.index);
      if(/\b(?:t|tr)\($/.test(before))continue;
      // 常量定义 / 标签 / 注释性质，列出供人工判断
      console.log(path.relative(root,f)+':'+(li+1)+': '+line.trim().slice(0,150));n++;break;
    }
  }
}
console.log('candidate lines:',n);
