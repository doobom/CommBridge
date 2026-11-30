import { afterEach, describe, expect, it } from 'vitest';
import { EN, getLang, setGlobalLang, tr, translate } from './strings';
import { HELP_SECTIONS } from './help-content';

afterEach(() => setGlobalLang('zh'));

describe('i18n 基础层', () => {
  it('zh 模式原样返回中文 key', () => {
    expect(translate('zh', '新建会话')).toBe('新建会话');
    expect(translate('zh', '会话列表 ({n})', { n: 3 })).toBe('会话列表 (3)');
  });

  it('en 模式查英文表并做插值', () => {
    expect(translate('en', '新建会话')).toBe('New session');
    expect(translate('en', '会话列表 ({n})', { n: 3 })).toBe('Sessions (3)');
    expect(translate('en', '串口已打开 {path} @ {baud}', { path: 'COM3', baud: 9600 }))
      .toBe('Serial opened COM3 @ 9600');
  });

  it('缺失翻译回退中文，不会白屏', () => {
    expect(translate('en', '这是一个未翻译的临时文案')).toBe('这是一个未翻译的临时文案');
  });

  it('tr() 跟随全局语言，主进程 / useComm 共享', () => {
    expect(tr('已断开')).toBe('已断开');
    setGlobalLang('en');
    expect(getLang()).toBe('en');
    expect(tr('已断开')).toBe('Disconnected');
    expect(tr('MQTT 错误：{msg}', { msg: 'boom' })).toBe('MQTT error: boom');
  });

  it('英文字典完整：条目非空且占位符与中文 key 一致', () => {
    const keys = Object.keys(EN);
    expect(keys.length).toBeGreaterThan(400);
    const ph = (s: string) =>
      [...s.matchAll(/\{([A-Za-z][A-Za-z0-9_]*)\}/g)].map((m) => m[1]).sort().join(',');
    for (const k of keys) {
      expect(EN[k].length, `empty translation for ${k}`).toBeGreaterThan(0);
      expect(ph(EN[k]), `placeholder mismatch for ${k}`).toBe(ph(k));
    }
  });
});

// 程序内帮助：HelpDrawer 用 t(section.title) / t(item) 动态取值，
// 这些 key 不在 t('字面量') 里，check-i18n.cjs 的静态正则抓不到，
// 因此在这里直接遍历数据源，确保每条帮助文案都有真实英文译文。
describe('程序内帮助文案 i18n 覆盖', () => {
  const all = HELP_SECTIONS.flatMap((s) => [s.title, ...s.items]);
  const cjk = /[\u4e00-\u9fa5]/;
  const ph = (s: string) =>
    [...s.matchAll(/\{([A-Za-z][A-Za-z0-9_]*)\}/g)].map((m) => m[1]).sort().join(',');

  it('分节齐全且每条 help 文案都有非空英文译文', () => {
    expect(HELP_SECTIONS.length).toBeGreaterThanOrEqual(8);
    expect(all.length).toBeGreaterThan(50);
    for (const k of all) {
      expect(EN[k], `missing help translation for ${k}`).toBeDefined();
      expect(EN[k].trim().length, `empty help translation for ${k}`).toBeGreaterThan(0);
      expect(EN[k], `untranslated (identical) help string: ${k}`).not.toBe(k);
      expect(ph(EN[k]), `placeholder mismatch for ${k}`).toBe(ph(k));
    }
  });

  it('英文帮助译文不残留中文（协议名 / 按钮文字引用除外）', () => {
    // 唯一允许出现中文的是被显式引用的界面标签；目前译文已改为通用描述。
    const leftovers = all.filter((k) => cjk.test(EN[k]));
    expect(leftovers.map((k) => EN[k]), `Chinese left in EN help: ${leftovers.join(' | ')}`).toEqual([]);
  });

  it('帮助文案在英文模式下可通过 translate() 正常渲染', () => {
    for (const k of all) {
      expect(translate('en', k)).toBe(EN[k]);
      expect(cjk.test(translate('en', k))).toBe(false);
    }
  });
});
