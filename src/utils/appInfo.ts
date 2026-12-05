import type { AppInfo } from '../types';

/** 「关于」栏目展示与诊断信息共用的静态常量。 */
export const CONTACT_EMAIL = 'commbridge@def.run';
export const REPOSITORY_URL = 'https://github.com/doobom/CommBridge';

const APP_INFO_KEYS: (keyof AppInfo)[] = [
  'version', 'productName', 'electron', 'node', 'chrome',
  'platform', 'arch', 'configPath', 'logDir',
];

/** IPC 返回值属于不可信边界（跨进程），需要时先做一次轻量结构校验。 */
export function isAppInfo(value: unknown): value is AppInfo {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Record<string, unknown>;
  return APP_INFO_KEYS.every((key) => typeof obj[key] === 'string');
}

const fallback = (value: string | undefined): string =>
  value && value.trim() ? value : '-';

/**
 * 生成可复制的诊断文本。逐字段取值而非整体降级：即使 IPC 只返回部分字段，
 * 已有信息仍可展示；字段缺失、空串或运行时信息尚未到达时统一用 `-` 占位。
 */
export function formatDiagnostics(
  info: Partial<AppInfo> | null | undefined,
  email: string = CONTACT_EMAIL,
): string {
  const v = info && typeof info === 'object' ? info : null;
  return [
    `CommBridge ${fallback(v?.version)}`,
    `Electron ${fallback(v?.electron)} / Node ${fallback(v?.node)} / Chromium ${fallback(v?.chrome)}`,
    `${fallback(v?.platform)} ${fallback(v?.arch)}`,
    `Config: ${fallback(v?.configPath)}`,
    `Logs: ${fallback(v?.logDir)}`,
    `Contact: ${email}`,
  ].join('\n');
}
