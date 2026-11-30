import { useMemo, useState } from 'react';
import { useI18n } from '../i18n';
import { HELP_SECTIONS } from '../i18n/help-content';

/**
 * 程序内帮助：文案全部走 t()，中英文与界面语言同步。
 * 结构化分节 + 搜索过滤（按当前语言渲染后的文本匹配，中英文都能搜）。
 */

export default function HelpDrawer({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return HELP_SECTIONS;
    return HELP_SECTIONS.map((s) => ({
      title: s.title,
      items: s.items.filter((it) => (t(s.title) + t(it)).toLowerCase().includes(q)),
    })).filter((s) => s.items.length > 0);
  }, [query, t]);

  return (
    <div className="drawer-mask" onClick={onClose}>
      <div className="drawer wide help-drawer" onClick={(e) => e.stopPropagation()}>
        <button className="icon-btn close" onClick={onClose} title={t('关闭')}>
          ×
        </button>
        <h3>{t('帮助 / 使用说明')}</h3>
        <div className="hint" style={{ marginTop: 0 }}>
          {t('CommBridge 串口 + 网络一体化调试工具。按主题查阅语法速查与常见问题，可直接搜索中英文关键词。')}
        </div>
        <input
          className="help-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('搜索帮助内容（中英文均可）')}
        />
        <div className="help-body">
          {filtered.length === 0 && <div className="hint">{t('没有匹配的帮助内容')}</div>}
          {filtered.map((s) => (
            <section key={s.title} className="help-section">
              <div className="help-title">{t(s.title)}</div>
              <ul>
                {s.items.map((it, i) => (
                  <li key={i}>{t(it)}</li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <div className="help-foot">
          {t('更多细节见项目 README.md；配置与方案均保存在可执行文件同目录的 commbridge.config.json。')}
        </div>
      </div>
    </div>
  );
}
