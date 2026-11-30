import { useRef, useState } from 'react';
import type { BatchPlan } from '../types';
import { useI18n, tr } from '../i18n';

/** 批量方案的历史导入 + JSON 导入导出。 */
export default function BatchImportExport({
  history,
  currentPlan,
  onImportSteps,
  onImportPlan,
}: {
  history: string[];
  currentPlan: BatchPlan | null;
  onImportSteps: (texts: string[]) => void;
  onImportPlan: (plan: BatchPlan) => void;
}) {
  const { t } = useI18n();
  const [showHistory, setShowHistory] = useState(false);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const fileRef = useRef<HTMLInputElement>(null);

  const togglePick = (i: number) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });
  };

  const importPicked = () => {
    const texts = Array.from(picked)
      .sort((a, b) => a - b)
      .map((i) => history[i])
      .filter(Boolean);
    if (texts.length) onImportSteps(texts);
    setPicked(new Set());
    setShowHistory(false);
  };

  const exportPlan = () => {
    if (!currentPlan) return;
    const json = JSON.stringify(currentPlan, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `batchplan_${currentPlan.name.replace(/[\\/:*?"<>|]/g, '_')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const importFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!parsed || !Array.isArray(parsed.steps)) throw new Error(t('不是有效的批量方案 JSON'));
        onImportPlan(parsed as BatchPlan);
      } catch (e: any) {
        alert(t('导入失败：') + (e?.message || e));
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="batch-io">
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button className="btn sm" onClick={() => setShowHistory((v) => !v)} disabled={!history.length}>
          {t('从历史导入')}
        </button>
        <button className="btn sm" onClick={exportPlan} disabled={!currentPlan}>{t('导出 JSON')}</button>
        <button className="btn sm" onClick={() => fileRef.current?.click()}>{t('导入 JSON')}</button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) importFile(f);
            e.target.value = '';
          }}
        />
      </div>
      {showHistory && (
        <div className="dbg-history" style={{ maxHeight: 160 }}>
          {history.map((h, i) => (
            <div key={i} className={`dbg-history-item ${picked.has(i) ? 'picked' : ''}`} onClick={() => togglePick(i)}>
              <input type="checkbox" checked={picked.has(i)} readOnly /> {h || t('(空行)')}
            </div>
          ))}
          <button className="btn sm primary" style={{ margin: 6 }} onClick={importPicked} disabled={!picked.size}>
            {t('导入选中为步骤（{n}）', { n: picked.size })}
          </button>
        </div>
      )}
    </div>
  );
}
