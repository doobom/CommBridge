import { useEffect, useState } from 'react';
import type { AppInfo } from '../types';
import { useI18n } from '../i18n';
import { CONTACT_EMAIL, REPOSITORY_URL, formatDiagnostics } from '../utils/appInfo';

/** 设置 → 关于：版本、联系方式、运行时诊断信息。外链由主进程 setWindowOpenHandler 统一转外部浏览器。 */
export default function AboutSection() {
  const { t } = useI18n();
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    void window.api.getAppInfo().then(setInfo).catch(() => setInfo(null));
  }, []);

  const rows: [string, string][] = info
    ? [
        [t('版本'), info.version],
        [t('运行环境'), `Electron ${info.electron} · Node ${info.node} · Chromium ${info.chrome}`],
        [t('平台'), `${info.platform} / ${info.arch}`],
        [t('配置文件'), info.configPath],
        [t('日志目录'), info.logDir],
      ]
    : [];

  const copy = async () => {
    const ok = await window.api.copyText(formatDiagnostics(info)).catch(() => false);
    setCopied(ok);
    if (ok) window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="settings-section">
      <div className="settings-title">{t('关于')}</div>
      <div className="about-head">
        <img className="about-logo" src="logo.png" alt="CommBridge" />
        <div>
          <div className="about-name">CommBridge</div>
          <div className="hint">{t('串口与网络调试助手 · 含虚拟串口桥')}</div>
        </div>
      </div>

      {rows.length > 0 ? (
        <div className="about-grid">
          {rows.map(([k, v]) => (
            <div className="about-row" key={k}>
              <span className="about-key">{k}</span>
              <span className="mono about-val" title={v}>{v}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="hint">{t('运行环境信息读取中…')}</div>
      )}

      <div className="about-links">
        <span>{t('联系邮箱')}：</span>
        <a href={`mailto:${CONTACT_EMAIL}`} target="_blank" rel="noreferrer">{CONTACT_EMAIL}</a>
        <span className="about-sep">·</span>
        <a href={REPOSITORY_URL} target="_blank" rel="noreferrer">GitHub</a>
        <span className="about-sep">·</span>
        <span>MIT</span>
      </div>

      <div className="btn-row" style={{ marginTop: 8 }}>
        <button className="btn sm" onClick={() => void copy()}>
          {copied ? t('已复制诊断信息') : t('复制诊断信息')}
        </button>
      </div>
      <div className="hint">{t('反馈问题时附上诊断信息，便于定位版本与运行环境差异。')}</div>
      <div className="about-copy">© 2026 沐弦 · MIT License</div>
    </div>
  );
}
