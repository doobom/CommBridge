/**
 * electron-builder afterPack 钩子：精简最终 app 目录，减小单文件包体积并加快解压。
 *
 * 只删除「运行时绝对不会加载」的文件：
 *  - 非目标平台的串口原生 prebuild（按 electronPlatformName 判定，支持 mac / win CI）
 *  - app.asar.unpacked 里残留的 source map、类型声明、文档
 *
 * asar 内部的 node_modules 裁剪由 package.json 的 files 负向规则完成，
 * electronLanguages 负责裁剪 locales/*.pak，两者都不在本脚本里重复处理。
 * RI-enabled 串口原生模块是 Windows 专用补丁，macOS / Linux 直接跳过，不能阻塞打包。
 */
const fs = require('fs');
const path = require('path');

// 许可证 / NOTICE 属于再分发必须保留的文本，明确排除在清理范围外
const KEEP_NAME = /^(license|licence|copying|notice|unlicense)/i;
// 本机重建原生模块会留下 MSVC 中间产物（.iobj/.ipdb/.tlog/.vcxproj…），
// 它们不参与运行，却会让 app.asar.unpacked 体积超出 verify-dist 门禁。
const JUNK_EXT = /\.(map|ts|mts|cts|tsbuildinfo|md|markdown|c|cc|cpp|h|hpp|gyp|gypi|flow|yaml|yml|txt|obj|iobj|ipdb|pdb|exp|lib|ilk|tlog|vcxproj|filters|sln|suo|lastbuildstate|log)$/i;
const JUNK_NAME = /^(readme|changelog|changes|history|authors|contributors|contributing|patents|security|code_of_conduct)/i;

function dirSize(dir) {
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const p = path.join(cur, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.isFile()) {
        try {
          total += fs.statSync(p).size;
        } catch {
          /* ignore */
        }
      }
    }
  }
  return total;
}

function pruneUnpacked(root) {
  let removedFiles = 0;
  let removedBytes = 0;
  if (!fs.existsSync(root)) return { removedFiles, removedBytes };

  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        stack.push(p);
        continue;
      }
      if (KEEP_NAME.test(e.name)) continue;
      if (!JUNK_EXT.test(e.name) && !JUNK_NAME.test(e.name)) continue;
      try {
        const size = fs.statSync(p).size;
        fs.rmSync(p, { force: true });
        removedFiles++;
        removedBytes += size;
      } catch {
        /* ignore */
      }
    }
  }
  return { removedFiles, removedBytes };
}

/** macOS 的资源目录在 .app bundle 内；Windows / Linux 才直接在 appOutDir 下。 */
function resolveMacResources(appOutDir) {
  const candidates = [path.join(appOutDir, 'CommBridge.app', 'Contents', 'Resources')];
  try {
    for (const name of fs.readdirSync(appOutDir)) {
      if (name.endsWith('.app')) {
        candidates.push(path.join(appOutDir, name, 'Contents', 'Resources'));
      }
    }
  } catch {
    /* appOutDir 尚未生成，回退到默认候选 */
  }
  return candidates.find((p) => fs.existsSync(p)) || candidates[0];
}

module.exports = async function afterPack(context) {
  const appOutDir = context.appOutDir;
  // electron-builder 传入 'win32' | 'darwin' | 'linux'；本地直接调用时回退到当前平台
  const platform = context.electronPlatformName || process.platform;
  // 修正：先前统一用 appOutDir/resources，macOS 上该路径不存在，导致 prebuild 裁剪与
  // junk 清理被整体跳过（v1.9.2 第二次 CI 由 verify-mac.cjs 捕获：10 个 .node 中 9 个非 darwin）。
  const resources = platform === 'darwin'
    ? resolveMacResources(appOutDir)
    : path.join(appOutDir, 'resources');
  const unpacked = path.join(resources, 'app.asar.unpacked');
  const prebuilds = path.join(
    unpacked,
    'node_modules',
    '@serialport',
    'bindings-cpp',
    'prebuilds'
  );

  // 1. 只保留目标平台的串口原生模块。
  //    Windows 目标固定 win32-x64（package.json 只打 x64）；macOS 用 darwin-x64+arm64 通用包。
  const keep = platform === 'win32'
    ? (name) => name === 'win32-x64'
    : platform === 'darwin'
      ? (name) => name.startsWith('darwin')
      : (name) => name.startsWith('linux');
  const droppedPlatforms = [];
  if (fs.existsSync(prebuilds)) {
    for (const name of fs.readdirSync(prebuilds)) {
      if (keep(name)) continue;
      const target = path.join(prebuilds, name);
      if (fs.statSync(target).isDirectory()) {
        fs.rmSync(target, { recursive: true, force: true });
        droppedPlatforms.push(name);
      }
    }
  }

  // 2. unpackage 目录里残留的文档 / source map / 类型文件（全平台通用）
  const junk = pruneUnpacked(unpacked);

  // 3. 用「补了 RI 信号线」的本地重建产物替换上游预编译二进制。
  //    上游 bindings-cpp 12.0.1 的 get() 只返回 cts/dsr/dcd，RI 必须靠这份补丁版提供。
  //    产物由 scripts/rebuild-bindings-ri.cjs 生成并随工程保存，打包机无需 MSVC。
  //    仅 Windows 执行；macOS 使用上游 prebuild，不要求 build/Release/bindings.node。
  if (platform === 'win32') {
    const riAsset = path.join(__dirname, '..', 'native', 'win32-x64', 'node.napi.node');
    const riTargets = [
      // node-gyp-build 优先找 build/Release，其次才找 prebuilds；两条路径都要覆盖，
      // 否则 CI 上 @electron/rebuild 生成的未打补丁版本会被优先加载。
      path.join(unpacked, 'node_modules', '@serialport', 'bindings-cpp', 'build', 'Release', 'bindings.node'),
      path.join(prebuilds, 'win32-x64', 'node.napi.node'),
    ];
    if (fs.existsSync(riAsset)) {
      let installed = 0;
      for (const target of riTargets) {
        if (!fs.existsSync(target)) continue;
        fs.copyFileSync(riAsset, target);
        installed++;
      }
      // prebuild 目标必须存在；不存在说明 asarUnpack 规则或依赖结构变了，直接失败更安全
      if (!fs.existsSync(riTargets[1])) throw new Error('[afterPack] win32-x64 prebuild missing, cannot install RI-enabled bindings');
      console.log(`[afterPack] RI-enabled serial bindings installed (${installed} path(s))`);
    } else {
      console.log('[afterPack] WARN: RI-enabled serial bindings asset missing; RI will read as unsupported');
    }
  } else {
    console.log(`[afterPack] ${platform}: skip Windows-only RI bindings patch`);
  }

  // 4. 输出体积，方便对比优化前后
  const sizeMb = (dirSize(appOutDir) / 1024 / 1024).toFixed(1);
  console.log(
    `[afterPack] ${path.basename(appOutDir)} = ${sizeMb} MB | ` +
      `platform: ${platform} | ` +
      `dropped prebuilds: ${droppedPlatforms.join(', ') || 'none'} | ` +
      `dropped junk files: ${junk.removedFiles} (${(junk.removedBytes / 1024).toFixed(0)} KB)`
  );
};
