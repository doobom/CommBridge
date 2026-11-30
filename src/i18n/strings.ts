/**
 * 轻量 i18n：以简体中文源文案作为 key，英文为唯一翻译层。
 *
 * 设计取舍：
 * - 不引入 i18next 等第三方依赖，避免增加 Electron 打包体积。
 * - key 直接用中文原文，组件里写 t('新建会话') 即可；zh 模式原样返回，
 *   en 模式查 EN 表；缺翻译时回退中文，不会白屏。
 * - 插值统一用 {name} 占位符，zh / en 都会做替换。
 * - 本文件是纯 TS（无 React / DOM），主进程与渲染端可共用。
 */
export type Lang = 'zh' | 'en';

export type TVars = Record<string, string | number>;

import { EN } from './en';

export { EN };

let globalLang: Lang = 'zh';

export function getLang(): Lang {
  return globalLang;
}

export function setGlobalLang(lang: Lang): void {
  globalLang = lang === 'en' ? 'en' : 'zh';
}

export function translate(lang: Lang, key: string, vars?: TVars): string {
  let s = lang === 'en' ? EN[key] ?? key : key;
  if (vars) {
    for (const k of Object.keys(vars)) s = s.split(`{${k}}`).join(String(vars[k]));
  }
  return s;
}

/** 供 useComm / 主进程生成运行时文案（连接状态、日志、监控事件）使用。 */
export function tr(key: string, vars?: TVars): string {
  return translate(globalLang, key, vars);
}
