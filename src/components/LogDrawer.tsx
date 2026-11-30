import { useCallback, useEffect, useMemo, useState } from 'react';
import { useI18n } from '../i18n';
import type { CommController } from '../hooks/useComm';
import type { AppLogEntry, AppLogLevel, AppLogSnapshot, AppLogSource } from '../types';
import { bytesToBase64 } from '../utils/base64';
import { filterLogEntries, formatLogText } from '../utils/appLog';

/**
 * 运行错误 / 崩溃日志抽屉。
 * 日志正文始终由主进程落盘；这里只负责拉取快照、筛选回看与导出，
 * 不缓存一份独立日志，避免与主进程 JSONL 内容不一致。
 */

const EMPTY: AppLogSnapshot = {
  entries: [], files: [], dir: '', crashDumps: '',
  totalBytes: 0, retainedDays: 14, maxFileBytes: 5 * 1024 * 1024,
};

const LEVELS: (AppLogLevel | 'all')[] = ['all', 'crash', 'error', 'warn'];
// i18n key 即中文源文案；动态取值不是静态字面量调用，由 extract-keys 收集字面量补译
const LEVEL_LABEL: Record<AppLogLevel | 'all', string> = {
  all: '全部', crash: '崩溃', error: '错误', warn: '警告',
};
const SOURCE_LABEL: Record<AppLogSource, string> = {
  main: '主进程', renderer: '界面', connection: '连接',
  ipc: '进程通信', config: '配置', system: '系统',
};

const pad = (n: number, len = 2) => String(n).padStart(len, '0');

function fmtTime(ts: number) {
  const d = new Date(ts);
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

function fmtStamp(ts = Date.now()) {
  const d = new Date(ts);
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function fmtSize(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

export default function LogDrawer({ comm, onClose }: { comm: CommController; onClose: () => void }) {
  const { t } = useI18n();
  const [snap, setSnap] = useState<AppLogSnapshot>(EMPTY);
  const [level, setLevel] = useState<AppLogLevel | 'all'>('all');
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  const load = useCallback(async () => {
    try {
      const s = await window.api.appLogList();
      setSnap(s);
    } catch (e: any) {
      setMsg(t('读取日志失败：{msg}', { msg: e?.message || String(e) }));
    }
  }, [t]);

  // 打开抽屉即清零顶栏未读红点
  const clearUnread = comm.clearAppLogUnread;
  useEffect(() => { clearUnread(); }, [clearUnread]);
  // useComm 的实时推送版本号变化时重新拉快照（其内部已做 200ms 节流）
  useEffect(() => { void load(); }, [load, comm.appLogVersion]);

  const visible = useMemo(
    () => filterLogEntries(snap.entries, level, query),
    [snap.entries, level, query]
  );

  const counts = useMemo(() => {
    const c = { all: snap.entries.length, crash: 0, error: 0, warn: 0 };
    for (const e of snap.entries) c[e.level]++;
    return c;
  }, [snap.entries]);

  const toggleStack = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const exportLog = async () => {
    if (!visible.length) { setMsg(t('当前没有可导出的日志')); return; }
    setBusy(true);
    setMsg('');
    try {
      const text = formatLogText(visible);
      const name = `commbridge-errlog-${fmtStamp()}.log`;
      const res = await window.api.appLogExport(bytesToBase64(new TextEncoder().encode(text)), name);
      setMsg(res.ok
        ? t('已导出：{path}', { path: res.path || '' })
        : t('导出失败：{msg}', { msg: res.message || '' }));
    } catch (e: any) {
      setMsg(t('导出失败：{msg}', { msg: e?.message || String(e) }));
    } finally {
      setBusy(false);
    }
  };

  const clearLog = async () => {
    setBusy(true);
    setMsg('');
    try {
      const res = await window.api.appLogClear();
      setMsg(res.ok ? t('日志已清空') : t('清空失败：{msg}', { msg: res.message || '' }));
      await load();
    } catch (e: any) {
      setMsg(t('清空失败：{msg}', { msg: e?.message || String(e) }));
    } finally {
      setBusy(false);
      setConfirmClear(false);
    }
  };

  const openDir = async () => {
    try { await window.api.appLogOpenDir(); }
    catch (e: any) { setMsg(t('打开目录失败：{msg}', { msg: e?.message || String(e) })); }
  };

  return (
    <div className="drawer-mask" onClick={onClose}>
      <div className="drawer wide log-drawer" onClick={(e) => e.stopPropagation()}>
        <button className="icon-btn close" onClick={onClose} title={t('关闭')}>×</button>
        <h3>{t('运行错误 / 崩溃日志')}</h3>
        <div className="hint" style={{ marginTop: 0 }}>
          {t('自动记录崩溃、运行错误与警告，按天写入可执行文件同目录的 logs/。内容已脱敏，不含报文与密码。')}
        </div>

        {comm.crashNotice && (
          <div className="log-crash-card">
            <div className="log-crash-title">⚠ {t(comm.crashNotice.reason)}</div>
            {comm.crashNotice.detail && <div className="hint">{t(comm.crashNotice.detail)}</div>}
            <div className="hint">
              {t('上次会话：{ts}', { ts: new Date(comm.crashNotice.ts).toLocaleString() })}
              {comm.crashNotice.version ? ` · ${t('版本 {v}', { v: comm.crashNotice.version })}` : ''}
              {comm.crashNotice.pid ? ` · PID ${comm.crashNotice.pid}` : ''}
            </div>
            <button className="btn sm" onClick={comm.dismissCrashNotice}>{t('知道了')}</button>
          </div>
        )}

        <div className="log-toolbar">
          <div className="toggle log-level-tabs">
            {LEVELS.map((lv) => (
              <button
                key={lv}
                className={level === lv ? 'on' : ''}
                onClick={() => setLevel(lv)}
              >
                {t(LEVEL_LABEL[lv])} {counts[lv]}
              </button>
            ))}
          </div>
          <input
            className="log-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('搜索消息 / 堆栈 / 会话')}
          />
          <button className="btn sm" onClick={() => void load()} disabled={busy}>{t('刷新')}</button>
        </div>

        <div className="log-body">
          {visible.length === 0 && (
            <div className="hint">{snap.entries.length === 0 ? t('暂无日志记录') : t('没有匹配的日志')}</div>
          )}
          {visible.map((e: AppLogEntry) => (
            <div key={e.id} className={`log-item log-${e.level}`}>
              <div
                className={`log-item-head ${e.stack ? 'clickable' : ''}`}
                onClick={() => e.stack && toggleStack(e.id)}
              >
                <span className={`log-badge lv-${e.level}`}>{t(LEVEL_LABEL[e.level])}</span>
                <span className="log-time">{fmtTime(e.ts)}</span>
                <span className="log-src">{t(SOURCE_LABEL[e.source])}</span>
                {e.stack && <span className="log-toggle">{expanded.has(e.id) ? '▾' : '▸'} {t('堆栈')}</span>}
              </div>
              <div className="log-msg">{e.message}</div>
              {(e.sessionId || e.context) && (
                <div className="log-meta">
                  {e.sessionId && <span>{t('会话：{id}', { id: e.sessionId })}</span>}
                  {e.context && <span>{e.context}</span>}
                </div>
              )}
              {e.stack && expanded.has(e.id) && <pre className="log-stack">{e.stack}</pre>}
            </div>
          ))}
        </div>

        {msg && <div className="log-msg-bar">{msg}</div>}

        <div className="log-actions">
          <button className="btn sm" onClick={() => void exportLog()} disabled={busy || !visible.length}>
            {t('导出日志')}
          </button>
          <button className="btn sm" onClick={() => void openDir()} disabled={busy}>
            {t('打开日志目录')}
          </button>
          {confirmClear ? (
            <>
              <button className="btn sm danger" onClick={() => void clearLog()} disabled={busy}>
                {t('确认清空')}
              </button>
              <button className="btn sm" onClick={() => setConfirmClear(false)} disabled={busy}>
                {t('取消')}
              </button>
            </>
          ) : (
            <button className="btn sm" onClick={() => setConfirmClear(true)} disabled={busy}>
              {t('清空日志')}
            </button>
          )}
        </div>

        <div className="log-foot">
          <div className="log-path"><span>{t('日志目录')}</span><code>{snap.dir || t('不可用')}</code></div>
          <div className="log-path"><span>{t('崩溃转储目录')}</span><code>{snap.crashDumps || t('不可用')}</code></div>
          <div className="hint">
            {t('共 {n} 个日志文件 · {size} · 保留 {days} 天 · 单文件超过 {mb}MB 自动分片', {
              n: snap.files.length,
              size: fmtSize(snap.totalBytes),
              days: snap.retainedDays,
              mb: Math.round(snap.maxFileBytes / 1024 / 1024),
            })}
          </div>
          <div className="hint">{t('日志已脱敏：报文内容、密码 / Token、证书与私钥路径都不会写入。')}</div>
        </div>
      </div>
    </div>
  );
}
