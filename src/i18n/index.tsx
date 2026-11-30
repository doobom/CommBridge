import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { setGlobalLang, translate, type Lang, type TVars } from './strings';

export type { Lang } from './strings';
export { tr, translate, setGlobalLang, getLang } from './strings';

interface I18nValue {
  lang: Lang;
  t: (key: string, vars?: TVars) => string;
  setLang: (lang: Lang) => void;
}

const I18nContext = createContext<I18nValue>({
  lang: 'zh',
  t: (key, vars) => translate('zh', key, vars),
  setLang: () => undefined,
});

/**
 * 语言状态由 useComm 持有并持久化到配置文件；Provider 只负责把 t() 分发给子组件，
 * 同时同步进程级语言给 useComm / 主进程生成的运行时文案。
 */
export function I18nProvider({
  lang,
  setLang,
  children,
}: {
  lang: Lang;
  setLang: (lang: Lang) => void;
  children: ReactNode;
}) {
  // 同步赋值（非 effect）：保证同一次渲染里 useComm 生成的文案用的就是新语言
  setGlobalLang(lang);
  const value = useMemo<I18nValue>(
    () => ({ lang, t: (key, vars) => translate(lang, key, vars), setLang }),
    [lang, setLang]
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  return useContext(I18nContext);
}
