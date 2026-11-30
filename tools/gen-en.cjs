// 由 tools/i18n-keys.json（提取的中文 key）+ tools/en-lines.txt（按序英文译文）生成 src/i18n/en.ts
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const keys = JSON.parse(fs.readFileSync(path.join(root, 'tools/i18n-keys.json'), 'utf8'));
const lines = fs.readFileSync(path.join(root, 'tools/en-lines.txt'), 'utf8').split(/\r?\n/);
if (lines[lines.length - 1] === '') lines.pop();
if (keys.length !== lines.length) {
  throw new Error(`key/line count mismatch: ${keys.length} vs ${lines.length}`);
}
const body = keys.map((k, i) => `  ${JSON.stringify(k)}: ${JSON.stringify(lines[i])},`).join('\n');
const out = `// 自动生成，请勿手工编辑；运行 node tools/gen-en.cjs 重新生成。\n` +
  `/** 英文文案表：key = 简体中文源文案（含 {占位符} 时须完全一致）。 */\n` +
  `export const EN: Record<string, string> = {\n${body}\n};\n`;
fs.writeFileSync(path.join(root, 'src/i18n/en.ts'), out, 'utf8');
console.log('generated src/i18n/en.ts with', keys.length, 'entries');
