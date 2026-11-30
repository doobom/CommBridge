import { describe, expect, it } from 'vitest';
import {
  addDissectPlan,
  makeDissectId,
  migrateLegacyDissect,
  normalizeDissectPlans,
  patchDissectPlan,
  removeDissectPlan,
  uniqueDissectName,
} from './dissectPlans';

const TEXT_A = 'addr,0,1,uint,big,16\ncrc,-2,2,hex,little,16';
const TEXT_B = 'head,0,2,hex,big,16\nlen,2,1,uint,big,10';

describe('自定义解析模板：保存 / 别名 / 多套管理', () => {
  it('另存为会生成唯一 id 并保留别名与正文', () => {
    const { plans, id } = addDissectPlan([], 'Modbus 温度帧', TEXT_A, 'modbus-rtu', 'fixed-id');
    expect(id).toBe('fixed-id');
    expect(plans).toHaveLength(1);
    expect(plans[0].name).toBe('Modbus 温度帧');
    expect(plans[0].text).toBe(TEXT_A);
    expect(plans[0].fromPreset).toBe('modbus-rtu');
  });

  it('别名重名自动追加序号，重命名自己不算冲突', () => {
    let plans = addDissectPlan([], '表 A', TEXT_A, undefined, 'a').plans;
    plans = addDissectPlan(plans, '表 A', TEXT_B, undefined, 'b').plans;
    plans = addDissectPlan(plans, '表 A', TEXT_B, undefined, 'c').plans;
    expect(plans.map((p) => p.name)).toEqual(['表 A', '表 A (2)', '表 A (3)']);
    // 「重命名自己」不与自身冲突：保持原名；改成已被占用的名字仍会自动加序号
    expect(patchDissectPlan(plans, 'a', { name: '表 A' }).find((p) => p.id === 'a')?.name).toBe('表 A');
    expect(patchDissectPlan(plans, 'b', { name: '表 A' }).find((p) => p.id === 'b')?.name).toBe('表 A (2)');
    expect(uniqueDissectName(plans, '')).toBe('Custom');
  });

  it('保存正文 / 删除模板互不影响其它模板', () => {
    let plans = addDissectPlan([], 'A', TEXT_A, undefined, 'a').plans;
    plans = addDissectPlan(plans, 'B', TEXT_B, undefined, 'b').plans;
    plans = patchDissectPlan(plans, 'a', { text: TEXT_B });
    expect(plans.find((p) => p.id === 'a')?.text).toBe(TEXT_B);
    expect(plans.find((p) => p.id === 'b')?.text).toBe(TEXT_B);
    plans = removeDissectPlan(plans, 'a');
    expect(plans.map((p) => p.id)).toEqual(['b']);
  });

  it('空别名回退为 Custom，空白字符与换行被清理', () => {
    expect(uniqueDissectName([], '   ')).toBe('Custom');
    expect(uniqueDissectName([], '  帧\n名  ')).toBe('帧 名');
  });
});

describe('旧配置 / 工作区快照规整', () => {
  it('丢弃无正文的脏项、补齐 id、去重 id', () => {
    const plans = normalizeDissectPlans([
      { id: 'x', name: '有效', text: TEXT_A },
      { id: 'x', name: '重复 id', text: TEXT_B },
      { name: '', text: TEXT_B },
      { id: 'y', name: '空正文', text: '   ' },
      null,
      42,
    ]);
    expect(plans).toHaveLength(3);
    expect(plans[0].id).toBe('x');
    expect(plans[1].id).toBe('x_2');
    expect(plans[2].id).toBeTruthy();
    expect(plans[2].name).toMatch(/^Custom/);
  });

  it('非数组输入返回空数组', () => {
    expect(normalizeDissectPlans(undefined)).toEqual([]);
    expect(normalizeDissectPlans({})).toEqual([]);
  });

  it('旧版单一 dissectDef 自动升级成一套可命名模板', () => {
    const m = migrateLegacyDissect([], TEXT_A, 'dlt645', '自定义', 'legacy');
    expect(m.activeId).toBe('legacy');
    expect(m.plans[0]).toEqual({ id: 'legacy', name: '自定义', text: TEXT_A, fromPreset: 'dlt645' });
  });

  it('已有模板或空草稿时不重复生成', () => {
    const existing = addDissectPlan([], 'A', TEXT_A, undefined, 'a').plans;
    expect(migrateLegacyDissect(existing, TEXT_B, 'custom', '自定义', 'legacy')).toEqual({
      plans: existing, activeId: '',
    });
    expect(migrateLegacyDissect([], '  ', 'custom', '自定义', 'legacy').activeId).toBe('');
  });

  it('makeDissectId 不会连续重复', () => {
    const ids = new Set(Array.from({ length: 50 }, () => makeDissectId()));
    expect(ids.size).toBe(50);
  });
});
