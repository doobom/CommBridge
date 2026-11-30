// 把解析引擎里的「静态中文错误文案」接入 tr()，英文模式下也能显示英文。可重复执行。
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..');
const jobs = {
  'src/utils/conversions.ts': {
    anchor: "import { computeChecksumByName } from './checksum';",
    strings: ['计算校验字段缺少结束符 ]','表达式括号不匹配','表达式中含无法解析的字符','表达式存在多余字符','校验字段前无可计算的数据'],
  },
  'src/utils/pattern.ts': {
    anchor: "import { evalComputedField, parseAsciiWithEscapes, parseHexWithEscapes, tokenize } from './conversions';",
    strings: ['接收模式为空','字面量不匹配','数据长度不足（字面量）','数据长度不足（通配字段）','数据长度不足（变量字段）','校验字段不匹配','数据长度不足（校验字段）'],
  },
  'src/utils/sweep.ts': {
    anchor: "import { intToBytes } from './envelope';",
    strings: ['模板中缺少变量字段 \\[N:var(#name)]','步长必须大于 0','最大值不能小于起始值','变量序列超过 65536 项，请缩小范围或增大步长'],
  },
};
let total = 0;
for (const [rel, job] of Object.entries(jobs)) {
  const p = path.join(root, rel);
  let s = fs.readFileSync(p, 'utf8');
  if (!s.includes("import { tr } from '../i18n/strings';")) {
    if (!s.includes(job.anchor)) throw new Error('import anchor missing: ' + rel);
    s = s.replace(job.anchor, job.anchor + "\nimport { tr } from '../i18n/strings';");
  }
  for (const k of job.strings) {
    for (const [needle, repl] of [
      [`throw new Error('${k}')`, `throw new Error(tr('${k}'))`],
      [`fail('${k}',`, `fail(tr('${k}'),`],
    ]) {
      if (s.includes(needle)) { s = s.split(needle).join(repl); total++; break; }
    }
  }
  fs.writeFileSync(p, s, 'utf8');
  console.log('updated', rel);
}
console.log('total wrapped:', total);
