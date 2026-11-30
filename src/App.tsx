import { useEffect, useState } from 'react';
import { useComm, type CommController } from './hooks/useComm';
import { I18nProvider, useI18n } from './i18n';
import Sidebar from './components/Sidebar';
import ConfigBar from './components/ConfigBar';
import DataView from './components/DataView';
import SendPanel from './components/SendPanel';
import ToolboxDrawer from './components/ToolboxDrawer';
import ForwardDrawer from './components/ForwardDrawer';
import MonitorDrawer from './components/MonitorDrawer';
import AutoReplyDrawer from './components/AutoReplyDrawer';
import BatchDrawer from './components/BatchDrawer';
import EnvelopeDrawer from './components/EnvelopeDrawer';
import SettingsDrawer from './components/SettingsDrawer';
import SweepDrawer from './components/SweepDrawer';
import HelpDrawer from './components/HelpDrawer';
import LogDrawer from './components/LogDrawer';
import type { SessionKind } from './types';

export default function App() {
  const comm = useComm();
  return (
    <I18nProvider lang={comm.locale} setLang={comm.setLocale}>
      <AppShell comm={comm} />
    </I18nProvider>
  );
}

function AppShell({ comm }: { comm: CommController }) {
  const { t, lang } = useI18n();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [forwardOpen, setForwardOpen] = useState(false);
  const [monitorOpen, setMonitorOpen] = useState(false);
  const [autoReplyOpen, setAutoReplyOpen] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const [envelopeOpen, setEnvelopeOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sweepOpen, setSweepOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const active = comm.sessions.find((s) => s.id === comm.activeId) || null;
  const activeEnvelope = comm.envelopePlans.find((p) => p.enabled);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', comm.theme);
  }, [comm.theme]);

  useEffect(() => {
    document.documentElement.setAttribute('lang', lang === 'en' ? 'en' : 'zh-CN');
  }, [lang]);

  return (
    <div className={`app ${comm.sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      <div className="topbar">
        <div className="logo">
          <img className="logo-mark" src="./logo.svg" alt="CommBridge" draggable={false} />
          CommBridge
        </div>
        <div className="spacer" onDoubleClick={() => window.api.windowControl('max')} />
        <button className="icon-btn" onClick={() => setSweepOpen(true)} title={t('变量递增扫描发送')}>
          ⤴ {t('扫描')}
        </button>
        <button className="icon-btn" onClick={() => setForwardOpen(true)} title={t('数据转发')}>
          ⇄ {t('转发')}
        </button>
        <button className="icon-btn" onClick={() => setMonitorOpen(true)} title={t('活动监控')}>
          ▦ {t('监控')}
        </button>
        <button className="icon-btn" onClick={() => setBatchOpen(true)} title={t('批量发送')}>
          ▶ {t('批量')}
        </button>
        <button
          className={`icon-btn ${activeEnvelope ? 'active' : ''}`}
          onClick={() => setEnvelopeOpen(true)}
          title={activeEnvelope ? t('帧封装已启用：{name}', { name: activeEnvelope.name }) : t('帧封装 / 自定义附加位')}
        >
          ⊞ {t('帧封装')}{activeEnvelope ? '·' : ''}
        </button>
        <button className="icon-btn" onClick={() => setAutoReplyOpen(true)} title={t('自动应答')}>
          ↩ {t('应答')}
        </button>
        <button className="icon-btn" onClick={() => setDrawerOpen(true)} title={t('工具箱：校验计算 / Base64 编解码 / JSON 格式化')}>
          ∑ {t('工具箱')}
        </button>
        <button
          className={`icon-btn log-btn ${comm.appLogUnread > 0 ? 'has-unread' : ''}`}
          onClick={() => setLogOpen(true)}
          title={t('运行错误 / 崩溃日志')}
        >
          ⚠ {t('日志')}
          {comm.appLogUnread > 0 && (
            <span className="log-unread">{comm.appLogUnread > 99 ? '99+' : comm.appLogUnread}</span>
          )}
        </button>
        <button className="icon-btn" onClick={() => setHelpOpen(true)} title={t('帮助 / 使用说明')}>
          ? {t('帮助')}
        </button>
        {/* 置顶倒数第二、设置最后：两个「全局 / 窗口」类入口固定在最右侧，紧邻窗口控制 */}
        <button
          className={`icon-btn ${comm.alwaysOnTop ? 'active' : ''}`}
          onClick={() => comm.setAlwaysOnTop(!comm.alwaysOnTop)}
          title={comm.alwaysOnTop ? t('取消窗口置顶') : t('窗口置顶')}
        >
          {comm.alwaysOnTop ? `📌 ${t('已置顶')}` : `📌 ${t('置顶')}`}
        </button>
        <button className="icon-btn" onClick={() => setSettingsOpen(true)} title={t('设置')}>
          ⚙ {t('设置')}
        </button>
        <div className="win-ctrls">
          <button className="win-ctrl" title={t('最小化')} onClick={() => window.api.windowControl('min')}>
            <svg width="12" height="12" viewBox="0 0 12 12"><rect x="1.5" y="5.5" width="9" height="1.4" rx="0.7" fill="currentColor" /></svg>
          </button>
          <button className="win-ctrl" title={t('最大化 / 还原')} onClick={() => window.api.windowControl('max')}>
            <svg width="12" height="12" viewBox="0 0 12 12"><rect x="1.5" y="1.5" width="9" height="9" rx="1" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg>
          </button>
          <button className="win-ctrl close" title={t('关闭')} onClick={() => window.api.windowControl('close')}>
            <svg width="12" height="12" viewBox="0 0 12 12"><path d="M2.5 2.5 L9.5 9.5 M9.5 2.5 L2.5 9.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
          </button>
        </div>
      </div>

      {comm.crashNotice && (
        <div className="crash-banner">
          <span className="crash-icon">⚠</span>
          <span className="crash-text">{t(comm.crashNotice.reason)}</span>
          <button className="btn sm" onClick={() => setLogOpen(true)}>{t('查看日志')}</button>
          <button className="icon-btn" onClick={comm.dismissCrashNotice} title={t('忽略')}>×</button>
        </div>
      )}

      <Sidebar
        comm={comm}
        collapsed={comm.sidebarCollapsed}
        onToggle={() => comm.setSidebarCollapsed(!comm.sidebarCollapsed)}
      />

      <div className="main">
        {!active ? (
          <div className="empty-state">
            <div style={{ fontSize: 40 }}>🔌</div>
            <h2>{t('未选择会话')}</h2>
            <div>{t('从左侧新建一个「串口 / TCP / UDP」会话开始调试')}</div>
          </div>
        ) : (
          <>
            <ConfigBar session={active} comm={comm} />
            <DataView session={active} comm={comm} />
            <SendPanel session={active} comm={comm} />
          </>
        )}
      </div>

      {drawerOpen && <ToolboxDrawer onClose={() => setDrawerOpen(false)} />}
      {forwardOpen && <ForwardDrawer comm={comm} onClose={() => setForwardOpen(false)} />}
      {monitorOpen && <MonitorDrawer comm={comm} onClose={() => setMonitorOpen(false)} />}
      {autoReplyOpen && <AutoReplyDrawer comm={comm} onClose={() => setAutoReplyOpen(false)} />}
      {batchOpen && <BatchDrawer comm={comm} onClose={() => setBatchOpen(false)} />}
      {envelopeOpen && <EnvelopeDrawer comm={comm} onClose={() => setEnvelopeOpen(false)} />}
      {sweepOpen && <SweepDrawer comm={comm} onClose={() => setSweepOpen(false)} />}
      {settingsOpen && <SettingsDrawer comm={comm} onClose={() => setSettingsOpen(false)} />}
      {helpOpen && <HelpDrawer onClose={() => setHelpOpen(false)} />}
      {logOpen && <LogDrawer comm={comm} onClose={() => setLogOpen(false)} />}
    </div>
  );
}

export type { SessionKind };
