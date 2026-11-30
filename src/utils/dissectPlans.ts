// 自定义解析模板（多套 + 别名）的纯函数数据层。
// 不依赖 React / Electron，便于单元测试，也便于工作区快照导入时复用同一套规整逻辑。

import type { DissectPlan } from '../types';

export const MAX_DISSECT_PLANS = 200;
const MAX_NAME_LEN = 60;
const MAX_TEXT_LEN = 64 * 1024;

export function makeDissectId(): string {
  return `dp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function cleanName(v: unknown): string {
  return String(v ?? '').replace(/[\r\n\t]/g, ' ').trim().slice(0, MAX_NAME_LEN);
}

/** 生成不重复的别名；excludeId 用于「重命名自己」时忽略自身。 */
export function uniqueDissectName(
  plans: DissectPlan[],
  base: string,
  excludeId?: string,
): string {
  const wanted = cleanName(base) || 'Custom';
  const taken = new Set(
    plans.filter((p) => p.id !== excludeId).map((p) => cleanName(p.name).toLowerCase()),
  );
  if (!taken.has(wanted.toLowerCase())) return wanted;
  for (let i = 2; i < 10000; i++) {
    const candidate = `${wanted} (${i})`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return `${wanted} (${Date.now().toString(36)})`;
}

/**
 * 规整外部配置 / 工作区快照里的模板数组：
 * 丢掉无 text 的脏项、补齐缺失 id、去重 id、限制数量与文本长度。
 */
export function normalizeDissectPlans(raw: unknown): DissectPlan[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: DissectPlan[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const text = typeof r.text === 'string' ? r.text.slice(0, MAX_TEXT_LEN) : '';
    if (!text.trim()) continue;
    let id = typeof r.id === 'string' && r.id.trim() ? r.id.trim().slice(0, 80) : makeDissectId();
    if (seen.has(id)) {
      let i = 2;
      while (seen.has(`${id}_${i}`)) i++;
      id = `${id}_${i}`;
    }
    seen.add(id);
    const name = cleanName(r.name) || `Custom ${out.length + 1}`;
    const fromPreset = typeof r.fromPreset === 'string' ? r.fromPreset.slice(0, 60) : undefined;
    out.push({ id, name, text, ...(fromPreset ? { fromPreset } : {}) });
    if (out.length >= MAX_DISSECT_PLANS) break;
  }
  return out;
}

/** 另存为新模板；id 可由调用方预生成，便于同步更新「当前选中项」。 */
export function addDissectPlan(
  plans: DissectPlan[],
  name: string,
  text: string,
  fromPreset?: string,
  id: string = makeDissectId(),
): { plans: DissectPlan[]; id: string } {
  const finalName = uniqueDissectName(plans, name);
  const plan: DissectPlan = {
    id,
    name: finalName,
    text: String(text).slice(0, MAX_TEXT_LEN),
    ...(fromPreset ? { fromPreset } : {}),
  };
  return { plans: [...plans, plan].slice(-MAX_DISSECT_PLANS), id };
}

/** 保存正文 / 重命名；改名时同样走别名去重。 */
export function patchDissectPlan(
  plans: DissectPlan[],
  id: string,
  patch: Partial<Pick<DissectPlan, 'name' | 'text'>>,
): DissectPlan[] {
  return plans.map((p) => {
    if (p.id !== id) return p;
    const next: DissectPlan = { ...p };
    if (patch.name !== undefined) next.name = uniqueDissectName(plans, patch.name, id);
    if (patch.text !== undefined) next.text = String(patch.text).slice(0, MAX_TEXT_LEN);
    return next;
  });
}

export function removeDissectPlan(plans: DissectPlan[], id: string): DissectPlan[] {
  return plans.filter((p) => p.id !== id);
}

/**
 * 兼容 v1.7 的旧配置：当时只有单一 dissectDef + dissectPreset，没有可命名的模板列表。
 * 若存在旧草稿，自动升级成一套模板，避免用户升级后「之前写的解析规则不见了」。
 */
export function migrateLegacyDissect(
  plans: DissectPlan[],
  legacyDef: string,
  legacyPreset: string,
  legacyName: string,
  id: string = makeDissectId(),
): { plans: DissectPlan[]; activeId: string } {
  if (plans.length || !legacyDef.trim()) return { plans, activeId: '' };
  return {
    plans: [{ id, name: legacyName, text: legacyDef, fromPreset: legacyPreset || 'custom' }],
    activeId: id,
  };
}
