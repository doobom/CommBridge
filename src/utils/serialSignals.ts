// 串口信号线状态的纯函数规整层（主进程与渲染端共用，便于单测）。
//
// 背景：@serialport/bindings-cpp 12.0.1 的 get() 原生只返回 cts/dsr/dcd，
// RI（Win32 MS_RING_ON / POSIX TIOCM_RI）需要打过补丁的 .node 才会带上。
// 这里用「字段是否存在」判断驱动是否真的上报该线，而不是用布尔默认值伪装成低电平。

import type { ModemLine, SignalLevel } from '../types';

export interface ModemResult {
  cts: SignalLevel;
  dsr: SignalLevel;
  dcd: SignalLevel;
  ri: SignalLevel;
  supported: Record<ModemLine, boolean>;
  source: 'native' | 'fallback';
}

const LINES: ModemLine[] = ['cts', 'dsr', 'dcd', 'ri'];

/** get() 失败 / 会话不可用时的诚实回退：所有输入线都标为「未知」 */
export function fallbackModem(): ModemResult {
  return {
    cts: null,
    dsr: null,
    dcd: null,
    ri: null,
    supported: { cts: false, dsr: false, dcd: false, ri: false },
    source: 'fallback',
  };
}

/**
 * 把原生 get() 返回的 modem bits 规整成 UI 模型。
 * 兼容旧字段 rng（POSIX 部分实现把 RI 命名为 rng）。
 */
export function normalizeModemBits(raw: unknown): ModemResult {
  if (!raw || typeof raw !== 'object') return fallbackModem();
  const b = raw as Record<string, unknown>;
  const has = (k: string) => Object.prototype.hasOwnProperty.call(b, k);
  const riKey = has('ri') ? 'ri' : has('rng') ? 'rng' : null;
  const level = (k: string): SignalLevel => {
    if (!has(k)) return null;
    const v = b[k];
    return typeof v === 'boolean' ? v : !!v;
  };
  return {
    cts: level('cts'),
    dsr: level('dsr'),
    dcd: level('dcd'),
    ri: riKey ? level(riKey) : null,
    supported: {
      cts: has('cts'),
      dsr: has('dsr'),
      dcd: has('dcd'),
      ri: riKey !== null,
    },
    source: 'native',
  };
}

/** 供 UI 遍历：输入线的展示顺序 */
export const MODEM_LINES = LINES;
