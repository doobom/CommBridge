// 渲染端全局错误捕获：在 React 挂载之前安装，覆盖挂载期与运行期错误。
// 只做「上报」，不弹窗、不阻断业务；主进程负责脱敏、限流与落盘。

import type { AppLogEntry } from '../types';
import { tr } from '../i18n/strings';

type Report = (entry: Omit<AppLogEntry, 'id'>) => void;

let installed = false;
let reporting = false; // 防重入：上报通道自身抛错时不能再递归上报

function safeReport(entry: Omit<AppLogEntry, 'id'>) {
  if (reporting) return;
  reporting = true;
  try {
    window.api?.appLogAppend(entry);
  } catch {
    /* 主进程已崩溃 / preload 未就绪，放弃上报，避免二次异常 */
  } finally {
    reporting = false;
  }
}

function describe(reason: unknown): { message: string; stack?: string } {
  if (reason instanceof Error) {
    return { message: `${reason.name}: ${reason.message}`, stack: reason.stack };
  }
  if (reason === null || reason === undefined) return { message: String(reason) };
  if (typeof reason === 'object') {
    try { return { message: JSON.stringify(reason) }; } catch { return { message: String(reason) }; }
  }
  return { message: String(reason) };
}

/**
 * 安装 window.onerror / unhandledrejection / console.error 捕获。
 * 重复调用安全（React StrictMode 下 effect 会执行两次）。
 */
export function installGlobalErrorCapture(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  window.addEventListener('error', (ev: ErrorEvent) => {
    // 资源加载失败没有 error 对象，用 filename 定位
    if (ev.error instanceof Error) {
      const d = describe(ev.error);
      safeReport({
        ts: Date.now(), level: 'error', source: 'renderer',
        message: tr('渲染进程脚本错误：{msg}', { msg: d.message }),
        stack: d.stack,
        context: tr('{file}:{line}', { file: ev.filename || '(unknown)', line: ev.lineno || 0 }),
      });
    } else {
      safeReport({
        ts: Date.now(), level: 'error', source: 'renderer',
        message: tr('资源加载失败：{msg}', { msg: ev.message || '(unknown)' }),
        context: ev.filename,
      });
    }
  });

  window.addEventListener('unhandledrejection', (ev: PromiseRejectionEvent) => {
    const d = describe(ev.reason);
    safeReport({
      ts: Date.now(), level: 'error', source: 'renderer',
      message: tr('未处理的 Promise 拒绝：{msg}', { msg: d.message }),
      stack: d.stack,
    });
  });

  // console.error 常见于第三方库告警与 React 警告；包装一次但保持原行为
  const original = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    original(...args);
    if (reporting) return;
    const text = args.map(describe).map((d) => d.message).join(' ');
    const stack = args.map(describe).map((d) => d.stack).filter(Boolean).join('\n');
    safeReport({
      ts: Date.now(), level: 'warn', source: 'renderer',
      message: tr('控制台错误：{msg}', { msg: text }),
      ...(stack ? { stack } : {}),
    });
  };
}

/** 供 React ErrorBoundary 与业务代码主动上报 */
export function reportRendererError(
  message: string,
  extra?: { level?: AppLogEntry['level']; stack?: string; context?: string; sessionId?: string },
) {
  safeReport({
    ts: Date.now(),
    level: extra?.level || 'error',
    source: 'renderer',
    message,
    ...(extra?.stack ? { stack: extra.stack } : {}),
    ...(extra?.context ? { context: extra.context } : {}),
    ...(extra?.sessionId ? { sessionId: extra.sessionId } : {}),
  });
}
