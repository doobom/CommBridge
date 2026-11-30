import { useState } from 'react';
import type { CommController } from '../hooks/useComm';
import type { AutoReplyRule, JsonBinding } from '../types';
import { formatTime } from '../utils/timestamp';
import { compileMatchPattern } from '../utils/pattern';
import PatternDebugger from './PatternDebugger';
import { useI18n, tr } from '../i18n';

const uid = () => `r_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

const EMPTY_RULE = (): AutoReplyRule => ({
  id: uid(),
  name: tr('新规则'),
  enabled: true,
  sessionIds: [],
  matchMode: 'ascii',
  match: '',
  replyMode: 'ascii',
  reply: '',
  matchKind: 'pattern',
  jsonPath: '$',
  jsonExpect: '',
  jsonBindings: [],
  jsonStripHttp: true,
});

export default function AutoReplyDrawer({ comm, onClose }: { comm: CommController; onClose: () => void }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<AutoReplyRule | null>(null);
  const [showDebugger, setShowDebugger] = useState(false);
  const log = [...comm.autoReplyLog].reverse().slice(0, 40);
  const active = comm.sessions.find((s) => s.id === comm.activeId);
  const historyLines = active ? comm.getLines(active.id) : [];

  const startEdit = (rule: AutoReplyRule) => setDraft({ ...rule, sessionIds: [...rule.sessionIds] });
  const saveDraft = () => {
    if (!draft) return;
    const isJson = draft.matchKind === 'json';
    if (!draft.reply.trim()) {
      alert(t('回复模式不能为空'));
      return;
    }
    if (isJson) {
      if (!(draft.jsonPath || '').trim()) {
        alert(t('JSON 条件路径不能为空'));
        return;
      }
      for (const b of draft.jsonBindings || []) {
        if (b.varName && !/^[A-Za-z_]\w*$/.test(b.varName)) {
          alert(t('绑定变量名不合法：{name}', { name: b.varName }));
          return;
        }
      }
    } else {
      if (!draft.match.trim()) {
        alert(t('接收模式不能为空'));
        return;
      }
      try {
        compileMatchPattern(draft.match, draft.matchMode);
      } catch (err: any) {
        alert(t('接收模式语法错误：') + (err?.message || err));
        return;
      }
    }
    const exists = comm.autoReplyRules.some((r) => r.id === draft.id);
    const next = exists
      ? comm.autoReplyRules.map((r) => (r.id === draft.id ? draft : r))
      : [...comm.autoReplyRules, draft];
    comm.setAutoReplyRules(next);
    setDraft(null);
  };
  const delRule = (id: string) => {
    comm.setAutoReplyRules(comm.autoReplyRules.filter((r) => r.id !== id));
    if (draft?.id === id) setDraft(null);
  };
  const toggleRule = (id: string) => {
    comm.setAutoReplyRules(
      comm.autoReplyRules.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r))
    );
  };
  const toggleScope = (id: string) => {
    if (!draft) return;
    const list = draft.sessionIds.includes(id)
      ? draft.sessionIds.filter((x) => x !== id)
      : [...draft.sessionIds, id];
    setDraft({ ...draft, sessionIds: list });
  };

  const isJson = draft?.matchKind === 'json';
  const patchBinding = (i: number, patch: Partial<JsonBinding>) => {
    if (!draft) return;
    const list = [...(draft.jsonBindings || [])];
    list[i] = { ...list[i], ...patch };
    setDraft({ ...draft, jsonBindings: list });
  };
  const addBinding = () => {
    if (!draft) return;
    setDraft({ ...draft, jsonBindings: [...(draft.jsonBindings || []), { path: '', varName: '' }] });
  };
  const delBinding = (i: number) => {
    if (!draft) return;
    setDraft({ ...draft, jsonBindings: (draft.jsonBindings || []).filter((_, k) => k !== i) });
  };

  return (
    <div className="drawer-mask" onClick={onClose}>
      <div className="drawer wide" onClick={(e) => e.stopPropagation()}>
        <button className="icon-btn close" onClick={onClose}>
          ×
        </button>
        <h3>{t('自动应答')}</h3>
        <div className="hint" style={{ marginTop: 0 }}>
          {t('收到匹配的报文后，在同一会话自动回复。按规则顺序匹配，首条命中即回复。仅接收数据会触发。 支持流式拼帧：数据按静默间隔分帧，一帧分多次到达也能正确匹配。')}
        </div>

        <div className="row">
          <label>{t('接收模式语法')}</label>
          <div className="pattern-help">
            <code>\\[N:#name]</code> {t('捕获 N 字节为变量')} · <code>\\[N]</code> {t('跳过 N 字节')} ·{' '}
            <code>\\[N:calc(...)]</code> {t('校验比对')} · <code>\\[N:re(calc(...))]</code> {t('小端校验')}
            <br />
            {t('回复模式：')}<code>\\[N:gets(#name)]</code> {t('回填变量')} · <code>\\[N:re(gets(#name))]</code> {t('小端回填')} ·{' '}
            <code>\\[var(#name)]</code> {t('引用全局变量')} · <code>\\[N:calc(...)]</code> {t('按已生成回复字节算校验')}
            <br />
            {t('捕获 / 跳过 / 回填字段宽度最大 255 字节；calc 校验字段仍为 1~8 字节。')}
            <br />
            {t('JSON 规则：剥离 HTTP 头后按 $.path 判定（期望值留空 = 路径存在即命中），可把字段值绑定到全局变量，回复里用引用字段回填。')}
          </div>
        </div>

        <div className="row">
          <label className="cfg-inline">
            <input
              type="number"
              min={0}
              value={comm.autoReplyCooldownMs}
              onChange={(e) => comm.setAutoReplyCooldownMs(Math.max(0, Number(e.target.value) || 0))}
            />
            {t('每条规则独立抑制（ms，防环回自激；0=不抑制）')}
          </label>
          <label className="cfg-inline" style={{ marginLeft: 16 }}>
            <input
              type="number"
              min={10}
              value={comm.autoFrameTimeoutMs}
              onChange={(e) => comm.setAutoFrameTimeoutMs(Math.max(10, Number(e.target.value) || 80))}
            />
            {t('拼帧静默超时（ms，同一帧字节间隔上限）')}
          </label>
        </div>

        <div className="row" style={{ display: 'flex', gap: 8 }}>
          <button className="btn sm primary" onClick={() => setDraft(EMPTY_RULE())}>
            {t('+ 新建规则')}
          </button>
          <button className="btn sm" onClick={() => setShowDebugger((v) => !v)}>
            {showDebugger ? t('收起') : t('🔬 样例学习 / 调试器')}
          </button>
        </div>

        {showDebugger && (
          <div className="row">
            <PatternDebugger
              initialMatch={draft?.match || ''}
              initialReply={draft?.reply || ''}
              historyLines={historyLines}
              onUsePattern={(match, reply) => {
                if (draft) setDraft({ ...draft, match, reply });
                else setDraft({ ...EMPTY_RULE(), match, reply });
                setShowDebugger(false);
              }}
            />
          </div>
        )}

        {draft && (
          <div className="row ar-editor">
            <label>{t('规则编辑')}</label>
            <div className="ar-grid">
              <div className="ar-field span2">
                <label>{t('名称')}</label>
                <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
              </div>
              <div className="ar-field span2">
                <label>{t('作用会话（不选 = 全部会话）')}</label>
                <div className="mon-devices">
                  {comm.sessions.length === 0 && <span className="hint">{t('暂无会话')}</span>}
                  {comm.sessions.map((s) => (
                    <button
                      key={s.id}
                      className={`mon-dev ${draft.sessionIds.includes(s.id) ? 'on' : ''}`}
                      onClick={() => toggleScope(s.id)}
                    >
                      {s.name}
                    </button>
                  ))}
                </div>
              </div>
              <div className="ar-field span2">
                <label>{t('匹配方式')}</label>
                <div className="toggle">
                  <button className={!isJson ? 'on' : ''} onClick={() => setDraft({ ...draft, matchKind: 'pattern' })}>
                    {t('字节模式')}
                  </button>
                  <button className={isJson ? 'on' : ''} onClick={() => setDraft({ ...draft, matchKind: 'json' })}>
                    {t('JSON 字段')}
                  </button>
                </div>
              </div>
              {isJson && (
                <>
                  <div className="ar-field span2">
                    <label className="cfg-inline">
                      <input
                        type="checkbox"
                        checked={draft.jsonStripHttp !== false}
                        onChange={(e) => setDraft({ ...draft, jsonStripHttp: e.target.checked })}
                      />
                      {t('先剥离 HTTP 状态行与响应头，只解析 body')}
                    </label>
                    <div className="hint">{t('按 Content-Length 判定 body 是否到齐；chunked / gzip 暂不支持。')}</div>
                  </div>
                  <div className="ar-field">
                    <label>{t('条件路径')}</label>
                    <input
                      value={draft.jsonPath || ''}
                      placeholder="$.code"
                      onChange={(e) => setDraft({ ...draft, jsonPath: e.target.value })}
                    />
                  </div>
                  <div className="ar-field">
                    <label>{t('期望值（留空 = 路径存在即命中）')}</label>
                    <input
                      value={draft.jsonExpect || ''}
                      placeholder="0 / !=1"
                      onChange={(e) => setDraft({ ...draft, jsonExpect: e.target.value })}
                    />
                  </div>
                  <div className="ar-field span2">
                    <label>{t('取值绑定：把 JSON 字段写入全局变量，供回复引用')}</label>
                    {(draft.jsonBindings || []).map((b, i) => (
                      <div key={i} className="json-bind-row">
                        <input
                          className="field"
                          placeholder="$.data.token"
                          value={b.path}
                          onChange={(e) => patchBinding(i, { path: e.target.value })}
                        />
                        <span>→</span>
                        <input
                          className="field short"
                          placeholder="token"
                          value={b.varName}
                          onChange={(e) => patchBinding(i, { varName: e.target.value })}
                        />
                        <button className="btn sm danger" onClick={() => delBinding(i)}>×</button>
                      </div>
                    ))}
                    <button className="btn sm" onClick={addBinding}>{t('+ 添加绑定')}</button>
                  </div>
                </>
              )}
              <div className="ar-field span2" style={isJson ? { display: 'none' } : undefined}>
                <label className="cfg-inline" style={{ marginTop: 4 }}>
                  <input
                    type="checkbox"
                    checked={!!draft.storeVars}
                    onChange={(e) => setDraft({ ...draft, storeVars: e.target.checked })}
                  />
                  {t('把捕获变量写入全局变量表（供后续报文 / 发送框引用）')}
                </label>
                <div className="hint" style={{ marginTop: 4 }}>
                  {t('回复里可用 \\[var(#name)] 引用全局变量表；内置 sys_ts / sys_counter / sys_rx 仅自动应答可用。')}
                </div>
              </div>
              <div className="ar-field" style={isJson ? { display: 'none' } : undefined}>
                <label>{t('接收模式格式')}</label>
                <div className="toggle">
                  <button className={draft.matchMode === 'ascii' ? 'on' : ''} onClick={() => setDraft({ ...draft, matchMode: 'ascii' })}>
                    ASCII
                  </button>
                  <button className={draft.matchMode === 'hex' ? 'on' : ''} onClick={() => setDraft({ ...draft, matchMode: 'hex' })}>
                    HEX
                  </button>
                </div>
              </div>
              <div className="ar-field">
                <label>{t('回复模式格式')}</label>
                <div className="toggle">
                  <button className={draft.replyMode === 'ascii' ? 'on' : ''} onClick={() => setDraft({ ...draft, replyMode: 'ascii' })}>
                    ASCII
                  </button>
                  <button className={draft.replyMode === 'hex' ? 'on' : ''} onClick={() => setDraft({ ...draft, replyMode: 'hex' })}>
                    HEX
                  </button>
                </div>
              </div>
              <div className="ar-field span2" style={isJson ? { display: 'none' } : undefined}>
                <label>{t('接收模式（match）')}</label>
                <textarea
                  rows={3}
                  className="pattern-input"
                  value={draft.match}
                  placeholder={t('例如：\\[1:#addr]\\x06\\[2:#ram]\\[2:#data]\\[2:re(calc(0,-1,CRC16_MODBUS))]')}
                  onChange={(e) => setDraft({ ...draft, match: e.target.value })}
                />
              </div>
              <div className="ar-field span2">
                <label>{t('回复模式（reply）')}</label>
                <textarea
                  rows={3}
                  className="pattern-input"
                  value={draft.reply}
                  placeholder={t('例如：\\[1:gets(#addr)]\\x03\\[2:gets(#ram)]\\[2:gets(#data)]\\[2:re(calc(0,-1,CRC16_MODBUS))]')}
                  onChange={(e) => setDraft({ ...draft, reply: e.target.value })}
                />
              </div>
            </div>
            <div className="ar-actions">
              <button className="btn sm" onClick={() => setDraft(null)}>{t('取消')}</button>
              <button className="btn sm primary" onClick={saveDraft}>{t('保存规则')}</button>
            </div>
          </div>
        )}

        <div className="row">
          <label>{t('规则列表（{n}）', { n: comm.autoReplyRules.length })}</label>
          {comm.autoReplyRules.length === 0 && <div className="hint">{t('暂无规则')}</div>}
          {comm.autoReplyRules.map((r, i) => (
            <div key={r.id} className="rule-item">
              <div className="rule-line" style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <label className="cfg-inline" onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" checked={r.enabled} onChange={() => toggleRule(r.id)} /> {t('启用')}
                  </label>
                  <b>#{i + 1} {r.name}</b>
                  <span className="tag-mini">{r.sessionIds.length ? t('{n} 个会话', { n: r.sessionIds.length }) : t('全部会话')}</span>
                  {r.storeVars && <span className="tag-mini">{t('写变量')}</span>}
                  {r.matchKind === 'json' && <span className="tag-mini">JSON</span>}
                </div>
                <div className="rule-code">
                  {r.matchKind === 'json'
                    ? `JSON ${r.jsonPath || '$'} → ${r.jsonExpect || t('存在即命中')}`
                    : (r.match || t('(空)'))}
                </div>
                <div className="rule-code" style={{ color: 'var(--tx)' }}>→ {r.reply || t('(空)')}</div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <button className="btn sm" onClick={() => startEdit(r)}>{t('编辑')}</button>
                <button className="btn sm danger" onClick={() => delRule(r.id)}>{t('删除')}</button>
              </div>
            </div>
          ))}
        </div>

        <div className="row" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}>
          <label>{t('应答记录')}</label>
          <div className="mon-log">
            {log.length === 0 && <div className="hint">{t('暂无应答记录')}</div>}
            {log.map((entry, i) => (
              <div key={i} className="mon-log-item">
                <span className="mon-dot" style={{ background: entry.ok ? 'var(--ok)' : 'var(--err)' }} />
                <span className="mon-ts">{formatTime(entry.ts)}</span>
                <span className="mon-kind" style={{ color: entry.ok ? 'var(--ok)' : 'var(--err)' }}>
                  {entry.ok ? 'OK' : 'ERR'}
                </span>
                <span className="mon-text">
                  {entry.sessionName} · {entry.ruleName} · {entry.message}
                </span>
              </div>
            ))}
          </div>
          <button className="btn sm" style={{ alignSelf: 'flex-start', marginTop: 6 }} onClick={() => comm.setAutoReplyLog([])}>
            {t('清空记录')}
          </button>
        </div>
      </div>
    </div>
  );
}
