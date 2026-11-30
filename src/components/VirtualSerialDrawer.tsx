import { useEffect, useMemo, useState } from 'react';
import type { CommController } from '../hooks/useComm';
import type { PortInfo, VirtualPortRule, VspSelfTestResult } from '../types';
import {
  DEFAULT_VSP_BAUD, DEFAULT_VSP_TCP_PORT, isVirtualPort,
  makeVspId, vspEndpoint,
} from '../utils/virtualPort';
import { useI18n } from '../i18n';

const emptyRule = (sessionId: string): VirtualPortRule => ({
  id: makeVspId(),
  sessionId,
  backend: 'tcp',
  enabled: false,
  comPort: '',
  comPeerPort: '',
  baudRate: DEFAULT_VSP_BAUD,
  tcpPort: DEFAULT_VSP_TCP_PORT,
  localOnly: true,
  targetPeer: '',
});

/** 「VSP」配置抽屉：双后端 / 每会话独立映射 / 信号线仿真。入口在数据视图工具栏，不占顶栏。 */
export default function VirtualSerialDrawer({ comm, onClose }: { comm: CommController; onClose: () => void }) {
  const { t } = useI18n();
  // 冲突码 → 文案：必须用静态中文 key 调 t()，动态参数会漏出 i18n 提取。
  const conflictText = (code: string): string => {
    switch (code) {
      case 'EMPTY_SESSION': return t('请先选择要映射的会话');
      case 'DUP_SESSION': return t('该会话已有映射，一个会话只能绑定一条桥接规则');
      case 'EMPTY_COM': return t('请选择 CommBridge 要打开的串口');
      case 'SAME_COM': return t('端口对的两端不能是同一个串口');
      case 'DUP_COM': return t('该串口已被其它映射占用');
      case 'BAD_TCP': return t('TCP 端口应为 1~65535 的整数');
      case 'DUP_TCP': return t('该 TCP 端口已被其它映射占用');
      case 'TOO_MANY': return t('映射数量已达上限');
      default: return code;
    }
  };
  const [draft, setDraft] = useState<VirtualPortRule>(() =>
    emptyRule(comm.activeId || comm.sessions[0]?.id || ''));
  const [editingId, setEditingId] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [ports, setPorts] = useState<PortInfo[]>([]);
  const [testResult, setTestResult] = useState<VspSelfTestResult | null>(null);
  const [testingId, setTestingId] = useState('');

  const refreshPorts = () => {
    void window.api.listSerialPorts().then(setPorts).catch(() => setPorts([]));
  };
  useEffect(refreshPorts, []);

  const virtualPorts = useMemo(() => ports.filter(isVirtualPort), [ports]);
  const statusOf = (ruleId: string) => comm.vspStatus.find((s) => s.ruleId === ruleId);
  const nameOf = (sessionId: string) => comm.sessions.find((s) => s.id === sessionId)?.name || sessionId;
  const isSessionOpen = (sessionId: string) =>
    comm.sessions.find((s) => s.id === sessionId)?.status === 'open';

  const patch = (p: Partial<VirtualPortRule>) => setDraft((d) => ({ ...d, ...p }));
  const reset = () => {
    setDraft(emptyRule(comm.activeId || comm.sessions[0]?.id || ''));
    setEditingId('');
    setErr('');
  };

  const save = async () => {
    const wasEnabled = editingId
      ? (comm.virtualPorts.find((r) => r.id === editingId)?.enabled || false)
      : false;
    const code = comm.upsertVspRule({ ...draft, enabled: wasEnabled });
    if (code) { setErr(conflictText(code)); return; }
    // 编辑运行中的规则时重建主进程实例；直接用 draft 启动，避免读到 setState 之前的旧 ref
    if (wasEnabled) {
      await window.api.vspStop(editingId);
      const res = await window.api.vspStart({ ...draft, id: editingId, enabled: true });
      setMsg(res.ok ? t('映射已更新并重新启动') : t('桥接启动失败：{msg}', { msg: res.message || '' }));
    } else {
      setMsg(t('映射已保存，可点击「启动」开始桥接'));
    }
    setErr('');
    reset();
  };

  const toggleRun = async (r: VirtualPortRule) => {
    const res = await comm.setVspEnabled(r.id, !r.enabled);
    setMsg(res.ok
      ? (r.enabled ? t('桥接已停止') : t('桥接已启动'))
      : t('桥接启动失败：{msg}', { msg: res.message || '' }));
  };

  const runSelfTest = async (r: VirtualPortRule) => {
    if (testingId) return;
    setTestingId(r.id);
    setTestResult(null);
    try {
      setTestResult(await window.api.vspSelfTest(r.id));
    } catch (e: any) {
      setTestResult({
        ok: false, ruleId: r.id, backend: r.backend, endpoint: vspEndpoint(r),
        message: t('自检调用失败：{msg}', { msg: e?.message || String(e) }), checks: [],
      });
    } finally {
      setTestingId('');
    }
  };

  const startEdit = (r: VirtualPortRule) => {
    setEditingId(r.id);
    setDraft({ ...r });
    setErr('');
  };

  const signalText = (v: boolean | null | undefined): string =>
    v === null || v === undefined ? t('不支持') : (v ? t('高') : t('低'));

  return (
    <div className="drawer-mask" onClick={onClose}>
      <div className="drawer wide" onClick={(e) => e.stopPropagation()}>
        <button className="icon-btn close" onClick={onClose} title={t('关闭')}>×</button>
        <h3>{t('虚拟串口桥')}</h3>
        <div className="hint">
          {t('把会话双向映射为虚拟串口：上位机写入的字节原样发往远端，远端数据原样回送上位机；会话窗口里带 vsp 标记显示。')}
        </div>

        <div className="vsp-guide">
          <div>{t('真 COM 口后端：需先自行安装 com0com / VSPD 等内核驱动并创建端口对，本程序不安装、不分发驱动，也不调用外部配置程序。')}</div>
          <div>{t('TCP 后端：监听 127.0.0.1，零管理员权限；只认 COMx 的老软件可配合 com2tcp / hub4com 接入。BREAK 与波特率 pacing 仅上报状态，不产生真实时序。')}</div>
          <div>{t('启动桥接前必须先打开对应会话；会话未连接时启动会被拒绝。会话打开后，上一轮仍在运行的映射会自动重建。')}</div>
        </div>

        <div className="settings-section">
          <div className="settings-title">{t('映射规则')}</div>
          {comm.virtualPorts.length === 0 ? (
            <div className="hint">{t('暂无映射，可在下方新增。每个会话只能绑定一条规则。')}</div>
          ) : (
            <table className="var-table vsp-table">
              <thead>
                <tr>
                  <th>{t('会话')}</th>
                  <th>{t('后端')}</th>
                  <th>{t('端点')}</th>
                  <th>{t('状态')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {comm.virtualPorts.map((r) => {
                  const st = statusOf(r.id);
                  return (
                    <tr key={r.id}>
                      <td className="mono">
                        {nameOf(r.sessionId)}
                        <div className={`vsp-sub ${isSessionOpen(r.sessionId) ? 'vsp-on' : 'vsp-off'}`}>
                          {isSessionOpen(r.sessionId) ? t('会话已连接') : t('会话未连接')}
                        </div>
                      </td>
                      <td>{r.backend === 'com' ? t('真 COM 口') : 'TCP / RFC2217'}</td>
                      <td className="mono">{vspEndpoint(r)}</td>
                      <td>
                        {st?.running
                          ? <span className="vsp-on">{t('运行中')}</span>
                          : <span className="vsp-off">{t('未启动')}</span>}
                        {st?.message && <div className="vsp-sub">{st.message}</div>}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <button className="btn sm" onClick={() => void toggleRun(r)}>
                          {r.enabled ? t('停止') : t('启动')}
                        </button>{' '}
                        <button className="btn sm" onClick={() => startEdit(r)}>{t('编辑')}</button>{' '}
                        <button className="btn sm" disabled={!st?.running || !!testingId}
                          title={t('验证端口对方向与链路可用性，不向会话注入探针字节')}
                          onClick={() => void runSelfTest(r)}>
                          {testingId === r.id ? t('自检中…') : t('端口对自检')}
                        </button>{' '}
                        <button className="btn sm danger" onClick={() => comm.deleteVspRule(r.id)}>{t('删除')}</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {testResult && (
            <div className={`vsp-test ${testResult.ok ? 'ok' : 'bad'}`}>
              <div className="vsp-test-head">
                <b>{testResult.ok ? t('自检通过') : t('自检未通过')}</b> · <span className="mono">{testResult.endpoint}</span>
              </div>
              <div>{testResult.message}</div>
              {testResult.checks.length > 0 && (
                <ul className="vsp-test-list">
                  {testResult.checks.map((c, i) => <li key={i}>{c}</li>)}
                </ul>
              )}
            </div>
          )}
        </div>

        <div className="settings-section">
          <div className="settings-title">{editingId ? t('编辑映射') : t('新增映射')}</div>
          <div className="var-form">
            <div>
              <label>{t('映射会话')}</label>
              <select value={draft.sessionId} onChange={(e) => patch({ sessionId: e.target.value })}>
                {(comm.sessions.length ? comm.sessions : []).map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
                {comm.sessions.length === 0 && <option value="">{t('（请先新建会话）')}</option>}
              </select>
            </div>
            <div>
              <label>{t('后端')}</label>
              <select value={draft.backend} onChange={(e) => patch({ backend: e.target.value as VirtualPortRule['backend'] })}>
                <option value="tcp">{t('TCP / RFC2217（无驱动）')}</option>
                <option value="com">{t('真 COM 口（驱动端口对）')}</option>
              </select>
            </div>

            {draft.backend === 'tcp' ? (
              <>
                <div>
                  <label>{t('本地监听端口')}</label>
                  <input type="number" min={1} max={65535} value={draft.tcpPort}
                    onChange={(e) => patch({ tcpPort: Number(e.target.value) })} />
                </div>
                <div>
                  <label>{t('下发目标 peer（留空广播）')}</label>
                  <input value={draft.targetPeer} placeholder={t('例如 127.0.0.1:52341')}
                    onChange={(e) => patch({ targetPeer: e.target.value })} />
                </div>
              </>
            ) : (
              <>
                <div>
                  <label>
                    {t('CommBridge 打开的端口')}
                    <button className="vsp-refresh" onClick={refreshPorts} title={t('刷新端口列表')}>↻</button>
                  </label>
                  <select value={draft.comPort} onChange={(e) => patch({ comPort: e.target.value })}>
                    <option value="">{t('（选择串口）')}</option>
                    {ports.map((p) => (
                      <option key={p.path} value={p.path}>
                        {p.path}{isVirtualPort(p) ? ` · ${t('虚拟端口')}` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label>{t('留给上位机的另一端')}</label>
                  <select value={draft.comPeerPort} onChange={(e) => patch({ comPeerPort: e.target.value })}>
                    <option value="">{t('（不指定）')}</option>
                    {ports.filter((p) => p.path !== draft.comPort).map((p) => (
                      <option key={p.path} value={p.path}>{p.path}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label>{t('波特率')}</label>
                  <input type="number" min={300} max={921600} value={draft.baudRate}
                    onChange={(e) => patch({ baudRate: Number(e.target.value) })} />
                </div>
                <div className="vsp-detected">
                  {virtualPorts.length
                    ? t('检测到 {n} 个虚拟端口，可直接选用', { n: virtualPorts.length })
                    : t('未检测到虚拟端口，请先安装驱动并创建端口对')}
                </div>
              </>
            )}
          </div>
          <div className="btn-row" style={{ marginTop: 10 }}>
            <button className="btn primary" onClick={save}>{editingId ? t('保存修改') : t('新增映射')}</button>
            {editingId && <button className="btn" onClick={reset}>{t('取消编辑')}</button>}
          </div>
          {err && <div className="var-err">{err}</div>}
          {msg && <div className="hint">{msg}</div>}
        </div>

        <div className="settings-section">
          <div className="settings-title">{t('信号线仿真')}</div>
          {comm.vspStatus.length === 0 ? (
            <div className="hint">{t('启动映射后可查看并手动置位信号线。')}</div>
          ) : comm.vspStatus.map((st) => (
            <div className="vsp-signals" key={st.ruleId}>
              <div className="vsp-signals-head">
                <b>{nameOf(st.sessionId)}</b> · {st.endpoint}
              </div>
              <div className="vsp-bits">
                {(['cts', 'dsr', 'dcd', 'ri', 'rts', 'dtr', 'brk'] as const).map((k) => (
                  <span key={k} className={`vsp-bit ${st.signals[k] ? 'on' : ''}`}>
                    {k.toUpperCase()} · {signalText(st.signals[k])}
                  </span>
                ))}
              </div>
              <div className="btn-row" style={{ marginTop: 6 }}>
                <button className="btn sm" onClick={() => comm.setVspSignals(st.ruleId, { rts: !st.signals.rts })}>
                  {t('切换 RTS')}
                </button>
                <button className="btn sm" onClick={() => comm.setVspSignals(st.ruleId, { dtr: !st.signals.dtr })}>
                  {t('切换 DTR')}
                </button>
                <button className="btn sm" onClick={() => comm.setVspSignals(st.ruleId, { brk: !st.signals.brk })}>
                  {t('切换 BREAK')}
                </button>
              </div>
              {st.limits.length > 0 && <div className="hint">{st.limits.join(' · ')}</div>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
