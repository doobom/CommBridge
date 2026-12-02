import { useState } from 'react';
import type { CommController } from '../hooks/useComm';
import type { Locale, SessionKind } from '../types';
import { useI18n } from '../i18n';
import VariablesSection from './VariablesSection';
import AboutSection from './AboutSection';

const KINDS: { value: SessionKind; label: string }[] = [
  { value: 'serial', label: '串口' },
  { value: 'tcp-client', label: 'TCP 客户端' },
  { value: 'tcp-server', label: 'TCP 服务端' },
  { value: 'udp', label: 'UDP' },
  { value: 'mqtt-client', label: 'MQTT 客户端' },
];

/** 全局设置：界面语言 + 外观模式 + 启动时默认打开会话。 */
export default function SettingsDrawer({ comm, onClose }: { comm: CommController; onClose: () => void }) {
  const { t, lang, setLang } = useI18n();
  const as = comm.autoStart;
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const [wsMsg, setWsMsg] = useState('');

  // Provider 的 setLang 就是 comm.setLocale：只调一次即可同步状态、配置文件与主进程语言
  const pickLang = (next: Locale) => setLang(next);

  const doExport = async () => {
    try {
      const res = await comm.exportWorkspaceFile(includeSecrets);
      setWsMsg(res.ok ? t('已导出：{path}', { path: res.path || '' }) : t('导出失败：{msg}', { msg: res.message || '' }));
    } catch (e: any) {
      setWsMsg(t('导出失败：{msg}', { msg: e?.message || String(e) }));
    }
  };

  const doImport = async () => {
    if (!window.confirm(t('导入会替换当前全部会话、规则与快捷指令，确定继续吗？'))) return;
    const res = await comm.importWorkspaceFile();
    if ('cancelled' in res && res.cancelled) return;
    if (!res.ok) {
      const err = 'error' in res ? res.error : '';
      const table: Record<string, string> = {
        BAD_JSON: t('文件不是有效的 JSON'),
        BAD_SHAPE: t('文件结构不正确'),
        BAD_CONFIG: t('缺少会话配置'),
        READ_FAILED: t('文件读取失败'),
      };
      setWsMsg(table[err || ''] || t('导入失败：{msg}', { msg: ('message' in res && res.message) || err || '' }));
      return;
    }
    setWsMsg(
      t('已导入 {n} 个会话', { n: res.sessions }) +
        (res.secretsOmitted ? t('；{n} 项敏感信息为空，请重新填写', { n: res.secretsOmitted }) : '')
    );
  };

  return (
    <div className="drawer-mask" onClick={onClose}>
      <div className="drawer" onClick={(e) => e.stopPropagation()}>
        <button className="icon-btn close" onClick={onClose} title={t('关闭')}>
          ×
        </button>
        <h3>{t('设置')}</h3>

        <div className="settings-section">
          <div className="settings-title">{t('界面语言 / Language')}</div>
          <div className="row">
            <label>{t('界面语言')}</label>
            <div className="toggle">
              <button className={lang === 'zh' ? 'on' : ''} onClick={() => pickLang('zh')}>
                简体中文
              </button>
              <button className={lang === 'en' ? 'on' : ''} onClick={() => pickLang('en')}>
                English
              </button>
            </div>
            <div className="hint">
              {t('切换后立即生效，并保存到配置文件；连接状态、监控记录、系统日志也会随语言显示。')}
            </div>
          </div>
        </div>

        <div className="settings-section">
          <div className="settings-title">{t('外观模式')}</div>
          <div className="row">
            <label>{t('界面主题')}</label>
            <div className="toggle">
              <button className={comm.theme === 'dark' ? 'on' : ''} onClick={() => comm.setTheme('dark')}>
                🌙 {t('暗色')}
              </button>
              <button className={comm.theme === 'light' ? 'on' : ''} onClick={() => comm.setTheme('light')}>
                ☀ {t('亮色')}
              </button>
            </div>
            <div className="hint">{t('切换后立即生效，并随配置保存，重启后自动恢复。')}</div>
          </div>
        </div>

        <div className="settings-section">
          <div className="settings-title">{t('启动时默认打开会话')}</div>
          <div className="row">
            <label className="checkbox-line">
              <input
                type="checkbox"
                checked={as.enabled}
                onChange={(e) => comm.setAutoStart({ enabled: e.target.checked })}
              />
              {t('打开程序时自动新建一个会话')}
            </label>
            <div className="hint">{t('关闭时保持空白工作区，需要手动新建会话。')}</div>
          </div>

          <div className={`settings-body ${as.enabled ? '' : 'disabled'}`}>
            <div className="row">
              <label>{t('会话类型')}</label>
              <select
                value={as.kind}
                disabled={!as.enabled}
                onChange={(e) => comm.setAutoStart({ kind: e.target.value as SessionKind, templateId: '' })}
              >
                {KINDS.map((k) => (
                  <option key={k.value} value={k.value}>
                    {t(k.label)}
                  </option>
                ))}
              </select>
            </div>

            <div className="row">
              <label>{t('参数模板（可选）')}</label>
              <select
                value={as.templateId || ''}
                disabled={!as.enabled}
                onChange={(e) => comm.setAutoStart({ templateId: e.target.value })}
              >
                <option value="">{t('使用类型默认参数')}</option>
                {comm.sessions
                  .filter((s) => s.kind === as.kind)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </select>
              <div className="hint">{t('从已保存的会话复制端口 / 地址 / 波特率等参数，仅复制参数，不复制连接状态。')}</div>
            </div>

            <div className="row">
              <label className="checkbox-line">
                <input
                  type="checkbox"
                  checked={as.autoConnect}
                  disabled={!as.enabled}
                  onChange={(e) => comm.setAutoStart({ autoConnect: e.target.checked })}
                />
                {t('新建后自动尝试连接')}
              </label>
              <div className="hint">{t('设备未插好或端口被占用时会连接失败，可在会话里手动重试。')}</div>
            </div>
          </div>
        </div>

        <VariablesSection comm={comm} />

        <div className="settings-section">
          <div className="settings-title">{t('工作区快照')}</div>
          <div className="row">
            <label className="checkbox-line">
              <input type="checkbox" checked={includeSecrets} onChange={(e) => setIncludeSecrets(e.target.checked)} />
              {t('导出时包含 MQTT 密码与凭证类变量')}
            </label>
            <div className="hint">{t('默认剔除密码与名称含 token / key / password 的变量值；快照包含会话参数、转发规则、快捷指令、批量 / 应答 / 封装 / 扫描方案、全局变量与全部设置。')}</div>
          </div>
          <div className="row btn-row">
            <button className="btn" onClick={doExport}>{t('导出快照…')}</button>
            <button className="btn" onClick={doImport}>{t('导入快照…')}</button>
          </div>
          {wsMsg && <div className="hint">{wsMsg}</div>}
        </div>

        <AboutSection />

        <div className="settings-foot">{t('所有设置会自动保存到可执行文件同目录的 commbridge.config.json。')}</div>
      </div>
    </div>
  );
}
