import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import electron from 'vite-plugin-electron/simple';
import path from 'node:path';

// 主进程必须保持这些包为运行时 require，绝不能内联：
// - serialport / @serialport/* 内含原生 .node，load-bindings.js 依赖 __dirname 定位 prebuilds，
//   一旦被打包进 main.js，__dirname 会变成 app.asar 根目录，node-gyp-build 将找不到原生模块。
// - mqtt 含动态 require 的 ws/tls 传输，内联后同样易出问题。
// Vite 8 起使用 rolldownOptions（rollupOptions 会被 vite-plugin-electron 的 setBuildOptions 删除）。
const mainExternal = (id: string): boolean =>
  id === 'serialport' ||
  id === 'mqtt' ||
  id === 'node-gyp-build' ||
  id.startsWith('serialport/') ||
  id.startsWith('@serialport/') ||
  id.startsWith('mqtt/') ||
  /^node:/.test(id);

export default defineConfig({
  plugins: [
    react(),
    electron({
      main: {
        entry: 'electron/main.ts',
        vite: {
          build: {
            outDir: 'dist-electron',
            rolldownOptions: {
              external: mainExternal,
            },
          },
        },
      },
      preload: {
        input: path.join(__dirname, 'electron/preload.ts'),
        vite: {
          build: {
            outDir: 'dist-electron',
          },
        },
      },
      renderer: {},
    }),
  ],
  build: {
    outDir: 'dist',
    chunkSizeWarningLimit: 1500,
  },
  server: {
    port: 5173,
    strictPort: false,
  },
});
