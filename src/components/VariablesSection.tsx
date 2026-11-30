import { useState } from 'react';
import type { CommController } from '../hooks/useComm';
import type { Variable, VariableEncoding } from '../types';
import { checkVariableName, encodeVariable, VARIABLE_ENCODINGS } from '../utils/variables';
import { bufferToHex } from '../utils/conversions';
import { useI18n } from '../i18n';

const EMPTY = {
  name: '',
  value: '',
  encoding: 'utf8' as VariableEncoding,
  readonly: false,
  persist: true,
};

/** 设置抽屉里的「全局变量」分区：CRUD + 值预览 + 安全属性。 */
export default function VariablesSection({ comm }: { comm: CommController }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState({ ...EMPTY });
  const [editingId, setEditingId] = useState('');
  const [err, setErr] = useState('');

  const errorText = (code: string): string => {
    switch (code) {
      case 'EMPTY': return t('变量名不能为空');
      case 'INVALID': return t('变量名只能含字母、数字、下划线，且不能以数字开头');
      case 'TOO_LONG': return t('变量名最长 64 个字符');
      case 'DUPLICATE': return t('变量名已存在');
      default: return '';
    }
  };

  const reset = () => { setDraft({ ...EMPTY }); setEditingId(''); setErr(''); };

  const submit = () => {
    const code = checkVariableName(draft.name, comm.variables, editingId || undefined);
    if (code) { setErr(errorText(code)); return; }
    const patch = {
      name: draft.name.trim(),
      value: draft.value,
      encoding: draft.encoding,
      readonly: draft.readonly,
      persist: draft.persist,
    };
    if (editingId) {
      const cur = comm.variables.find((v) => v.id === editingId);
      if (cur) comm.updateVariable({ ...cur, ...patch });
    } else {
      comm.addVariable(patch);
    }
    reset();
  };

  const startEdit = (v: Variable) => {
    setEditingId(v.id);
    setDraft({
      name: v.name, value: v.value, encoding: v.encoding,
      readonly: v.readonly, persist: v.persist,
    });
    setErr('');
  };

  const preview = (v: Variable): string => {
    try {
      const hex = bufferToHex(encodeVariable(v));
      return hex.length > 46 ? `${hex.slice(0, 46)}…` : (hex || '—');
    } catch {
      return t('值无法编码');
    }
  };

  return (
    <div className="settings-section">
      <div className="settings-title">{t('全局变量')}</div>
      <div className="hint">
        {t('发送框用 \\[var(#name)] 引用变量；自动应答可把捕获值写入变量，再在回复里回填。值只做字节插入，不参与表达式求值。')}
      </div>

      <div className="row">
        <div className="var-form">
          <div>
            <label>{t('名称')}</label>
            <input value={draft.name} placeholder="token" onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          </div>
          <div>
            <label>{t('值')}</label>
            <input value={draft.value} placeholder={t('文本 / HEX / 数值')} onChange={(e) => setDraft({ ...draft, value: e.target.value })} />
          </div>
          <div>
            <label>{t('编码')}</label>
            <select value={draft.encoding} onChange={(e) => setDraft({ ...draft, encoding: e.target.value as VariableEncoding })}>
              {VARIABLE_ENCODINGS.map((enc) => <option key={enc} value={enc}>{enc}</option>)}
            </select>
          </div>
          <button className="btn sm primary" onClick={submit}>
            {editingId ? t('保存修改') : t('新增变量')}
          </button>
        </div>
        <div className="var-flags">
          <label className="cfg-inline">
            <input type="checkbox" checked={draft.readonly} onChange={(e) => setDraft({ ...draft, readonly: e.target.checked })} />
            {t('只读（自动应答不可覆盖）')}
          </label>
          <label className="cfg-inline">
            <input type="checkbox" checked={draft.persist} onChange={(e) => setDraft({ ...draft, persist: e.target.checked })} />
            {t('随配置保存')}
          </label>
          {editingId && <button className="btn sm" onClick={reset}>{t('取消编辑')}</button>}
        </div>
        {err && <div className="var-err">{err}</div>}
      </div>

      <div className="row">
        {comm.variables.length === 0 ? (
          <div className="hint">{t('暂无变量。可在上方新增，或让自动应答规则把捕获值写入。')}</div>
        ) : (
          <table className="var-table">
            <thead>
              <tr>
                <th>{t('名称')}</th>
                <th>{t('值 / 预览字节')}</th>
                <th>{t('编码')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {comm.variables.map((v) => (
                <tr key={v.id}>
                  <td className="mono">
                    #{v.name}
                    {(v.readonly || !v.persist) && (
                      <div style={{ color: 'var(--text-faint)', fontSize: 10 }}>
                        {[v.readonly ? t('只读') : '', !v.persist ? t('不落盘') : ''].filter(Boolean).join(' / ')}
                      </div>
                    )}
                  </td>
                  <td className="mono">
                    {v.value || t('(空)')}
                    <div style={{ color: 'var(--text-faint)', fontSize: 10 }}>{preview(v)}</div>
                  </td>
                  <td>{v.encoding}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="btn sm" onClick={() => startEdit(v)}>{t('编辑')}</button>{' '}
                    <button className="btn sm danger" onClick={() => comm.deleteVariable(v.id)}>{t('删除')}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
