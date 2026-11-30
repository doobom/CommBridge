/**
 * 给 @serialport/bindings-cpp 的 get() 补上 RI（振铃指示）信号线。
 *
 * 上游 12.0.1 的 GetBaton 只把 cts / dsr / dcd 放进返回对象：
 *   Windows: cts=MS_CTS_ON, dsr=MS_DSR_ON, dcd=MS_RLSD_ON（漏掉 MS_RING_ON）
 *   POSIX  : cts=TIOCM_CTS, dsr=TIOCM_DSR, dcd=TIOCM_CD（漏掉 TIOCM_RI / TIOCM_RNG）
 * 因此 JS 层无论怎么写都拿不到 RI，必须改原生层并重新编译 .node。
 *
 * 本脚本是幂等的：已打过补丁则跳过；源文件与预期不符则明确报错，
 * 防止升级依赖后静默漏打补丁、导致发行版里 RI 又变成「不支持」。
 *
 * 用法：node scripts/patch-bindings-ri.cjs
 */
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const src = path.join(root, 'node_modules', '@serialport', 'bindings-cpp', 'src');
const MARK = '/* CommBridge: RI modem line */';

const PATCHES = [
  {
    file: 'serialport.h',
    edits: [
      {
        desc: 'GetBaton 增加 ri 字段',
        from: '  bool dcd = false;\n  bool lowLatency = false;',
        to: `  bool dcd = false;\n  bool ri = false; ${MARK}\n  bool lowLatency = false;`,
      },
      {
        desc: 'get() 返回对象暴露 ri',
        from: '    results.Set("dcd", dcd);\n    results.Set("lowLatency", lowLatency);',
        to: `    results.Set("dcd", dcd);\n    results.Set("ri", ri); ${MARK}\n    results.Set("lowLatency", lowLatency);`,
      },
    ],
  },
  {
    file: 'serialport_win.cpp',
    edits: [
      {
        desc: 'Windows 从 MS_RING_ON 读取 RI',
        from: '  dcd = bits & MS_RLSD_ON;\n}',
        to: `  dcd = bits & MS_RLSD_ON;\n  ri = bits & MS_RING_ON; ${MARK}\n}`,
      },
    ],
  },
  {
    file: 'serialport_unix.cpp',
    edits: [
      {
        desc: 'POSIX 从 TIOCM_RI / TIOCM_RNG 读取 RI',
        from: '  dcd = bits & TIOCM_CD;\n',
        to:
          '  dcd = bits & TIOCM_CD;\n' +
          '  ' + MARK + '\n' +
          '  #if defined(TIOCM_RI)\n' +
          '  ri = bits & TIOCM_RI;\n' +
          '  #elif defined(TIOCM_RNG)\n' +
          '  ri = bits & TIOCM_RNG;\n' +
          '  #endif\n',
      },
    ],
  },
];

let changed = 0;
for (const p of PATCHES) {
  const file = path.join(src, p.file);
  if (!fs.existsSync(file)) throw new Error(`[patch-ri] missing source: ${file}`);
  const original = fs.readFileSync(file, 'utf8');
  // npm 发布包多为 CRLF，补丁统一在 LF 视图上匹配，写回时恢复原始换行风格
  const eol = original.includes('\r\n') ? '\r\n' : '\n';
  let text = original.replace(/\r\n/g, '\n');
  const already = text.includes(MARK);
  for (const e of p.edits) {
    if (already) break;
    if (!text.includes(e.from)) {
      throw new Error(`[patch-ri] unexpected source in ${p.file}: ${e.desc}.\n` +
        '上游源码可能已变化，请人工核对补丁后再重建。');
    }
    text = text.replace(e.from, e.to);
    changed++;
  }
  if (!already) fs.writeFileSync(file, eol === '\r\n' ? text.replace(/\n/g, '\r\n') : text);
  console.log(`[patch-ri] ${p.file}: ${already ? 'already patched' : 'patched'}`);
}

console.log(`[patch-ri] done, edits=${changed}`);
