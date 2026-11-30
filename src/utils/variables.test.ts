import { describe, it, expect } from 'vitest';
import type { Variable } from '../types';
import {
  bytesToVariableValue,
  checkVariableName,
  encodeVariable,
  mergeCapturedVariables,
  normalizeVariables,
  removeVariable,
  upsertVariable,
  variableBytesMap,
  VARIABLE_ENCODINGS,
} from './variables';

const v = (over: Partial<Variable> = {}): Variable => ({
  id: 'a', name: 'token', value: 'ABC', encoding: 'utf8',
  readonly: false, persist: true, updatedAt: 1, ...over,
});

describe('变量名校验', () => {
  it('接受合法标识符并拒绝空 / 数字开头 / 特殊字符 / 超长 / 重名', () => {
    const list = [v()];
    expect(checkVariableName('seq', list)).toBe('');
    expect(checkVariableName('_x1', list)).toBe('');
    expect(checkVariableName('', list)).toBe('EMPTY');
    expect(checkVariableName('1abc', list)).toBe('INVALID');
    expect(checkVariableName('a-b', list)).toBe('INVALID');
    expect(checkVariableName('a'.repeat(65), list)).toBe('TOO_LONG');
    expect(checkVariableName('token', list)).toBe('DUPLICATE');
    // 编辑自己时允许沿用原名
    expect(checkVariableName('token', list, 'a')).toBe('');
  });
});

describe('变量值编码', () => {
  it('utf8 / hex', () => {
    expect([...encodeVariable(v({ value: 'AB' }))]).toEqual([0x41, 0x42]);
    expect([...encodeVariable(v({ value: '中', encoding: 'utf8' }))]).toEqual([0xe4, 0xb8, 0xad]);
    expect([...encodeVariable(v({ value: '0x01 02 AB', encoding: 'hex' }))]).toEqual([1, 2, 0xab]);
  });

  it('整数编码的大小端与宽度', () => {
    expect([...encodeVariable(v({ value: '4660', encoding: 'u16le' }))]).toEqual([0x34, 0x12]);
    expect([...encodeVariable(v({ value: '4660', encoding: 'u16be' }))]).toEqual([0x12, 0x34]);
    expect([...encodeVariable(v({ value: '0x12345678', encoding: 'u32le' }))]).toEqual([0x78, 0x56, 0x34, 0x12]);
    expect([...encodeVariable(v({ value: '255', encoding: 'u8' }))]).toEqual([0xff]);
  });

  it('非法 HEX / 越界数值明确抛错', () => {
    expect(() => encodeVariable(v({ value: 'ABC', encoding: 'hex' }))).toThrow(/even/);
    expect(() => encodeVariable(v({ value: 'ZZ', encoding: 'hex' }))).toThrow(/hex/);
    expect(() => encodeVariable(v({ value: '256', encoding: 'u8' }))).toThrow(/range/);
    expect(() => encodeVariable(v({ value: '-1', encoding: 'u16le' }))).toThrow(/range/);
    expect(() => encodeVariable(v({ value: 'abc', encoding: 'u16le' }))).toThrow(/number/);
  });

  it('字节反解与编码可往返', () => {
    const bytes = Uint8Array.from([0x34, 0x12]);
    expect(bytesToVariableValue(bytes, 'u16le')).toBe('4660');
    expect(bytesToVariableValue(bytes, 'u16be')).toBe('13330'); // 0x3412 大端
    expect(bytesToVariableValue(Uint8Array.from([0x41, 0x42]), 'utf8')).toBe('AB');
    expect(bytesToVariableValue(bytes, 'hex')).toBe('3412');
  });

  it('变量字典跳过无法编码的值，不污染发送路径', () => {
    const map = variableBytesMap([
      v({ name: 'ok', value: 'AB' }),
      v({ id: 'b', name: 'bad', value: 'ZZ', encoding: 'hex' }),
    ]);
    expect([...map.ok]).toEqual([0x41, 0x42]);
    expect(map.bad).toBeUndefined();
  });
});

describe('配置规整与 CRUD', () => {
  it('丢弃非法项、去重、补齐默认值', () => {
    const list = normalizeVariables([
      { name: 'a', value: 1, encoding: 'nope' },
      { name: '1bad' },
      { name: 'a', value: 'dup' },
      null,
    ]);
    expect(list).toHaveLength(1);
    expect(list[0].name).toBe('a');
    expect(list[0].value).toBe('');
    expect(list[0].encoding).toBe('utf8');
    expect(list[0].persist).toBe(true);
    expect(VARIABLE_ENCODINGS).toContain('u32be');
  });

  it('upsert / remove', () => {
    const a = v();
    const list = upsertVariable([a], { ...a, value: 'ZZ' });
    expect(list).toHaveLength(1);
    expect(list[0].value).toBe('ZZ');
    expect(upsertVariable(list, v({ id: 'b', name: 'b' }))).toHaveLength(2);
    expect(removeVariable(list, 'a')).toHaveLength(0);
  });
});

describe('自动应答捕获写入全局变量', () => {
  const bytes = new TextEncoder().encode('hello');

  it('store=false 时返回原数组（不触发重渲染）', () => {
    const list = [v()];
    expect(mergeCapturedVariables(list, { token: bytes }, false)).toBe(list);
  });

  it('新建变量、更新已有变量、跳过 readonly', () => {
    const list = [v({ id: 'ro', name: 'ro', readonly: true })];
    const next = mergeCapturedVariables(list, { token: bytes, ro: bytes, seq: Uint8Array.from([7]) }, true, 99);
    expect(next).toHaveLength(3);
    expect(next.find((x) => x.name === 'token')?.value).toBe('hello');
    expect(next.find((x) => x.name === 'ro')?.value).toBe('ABC'); // 未覆盖
    expect(next.find((x) => x.name === 'token')?.updatedAt).toBe(99);
  });

  it('值未变化时返回原数组', () => {
    const list = [v({ value: 'hello' })];
    expect(mergeCapturedVariables(list, { token: bytes }, true)).toBe(list);
  });

  it('非法名称不会写入', () => {
    expect(mergeCapturedVariables([], { '1bad': bytes }, true)).toHaveLength(0);
  });
});
