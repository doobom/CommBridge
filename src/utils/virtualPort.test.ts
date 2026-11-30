import { describe, expect, it } from 'vitest';
import {
  checkVspConflict, DEFAULT_VSP_BAUD, DEFAULT_VSP_TCP_PORT, isVirtualPort,
  normalizeVirtualPorts, vspEndpoint, vspStartBlock, VSP_PROBE_MAGIC,
} from './virtualPort';
import type { PortInfo, VirtualPortRule } from '../types';

const rule = (patch: Partial<VirtualPortRule> = {}): VirtualPortRule => ({
  id: 'v1',
  sessionId: 's1',
  backend: 'tcp',
  enabled: false,
  comPort: '',
  comPeerPort: '',
  baudRate: DEFAULT_VSP_BAUD,
  tcpPort: DEFAULT_VSP_TCP_PORT,
  localOnly: true,
  targetPeer: '',
  ...patch,
});

const port = (patch: Partial<PortInfo>): PortInfo => ({
  path: 'COM1', manufacturer: undefined, pnpId: undefined,
  vendorId: undefined, productId: undefined, ...patch,
});

describe('isVirtualPort', () => {
  it('recognises com0com pairs and commercial virtual port drivers', () => {
    expect(isVirtualPort(port({ path: 'CNCA0', manufacturer: 'com0com' }))).toBe(true);
    expect(isVirtualPort(port({ path: 'COM12', manufacturer: 'Eltima Virtual Serial Port' }))).toBe(true);
    expect(isVirtualPort(port({ path: 'COM8', manufacturer: 'Virtual Serial Port Emulator' }))).toBe(true);
  });

  it('does not flag physical adapters', () => {
    expect(isVirtualPort(port({ path: 'COM3', manufacturer: 'FTDI', vendorId: '0403' }))).toBe(false);
  });
});

describe('normalizeVirtualPorts', () => {
  it('fills defaults for missing fields', () => {
    const [r] = normalizeVirtualPorts([{ sessionId: 's1', backend: 'tcp' }]);
    expect(r.tcpPort).toBe(DEFAULT_VSP_TCP_PORT);
    expect(r.baudRate).toBe(DEFAULT_VSP_BAUD);
    expect(r.localOnly).toBe(true);
    expect(r.enabled).toBe(false);
    expect(r.id).toBeTruthy();
  });

  it('drops duplicate sessions, duplicate tcp ports and duplicate com ports', () => {
    const out = normalizeVirtualPorts([
      { sessionId: 's1', backend: 'tcp', tcpPort: 2217 },
      { sessionId: 's1', backend: 'tcp', tcpPort: 2218 },
      { sessionId: 's2', backend: 'tcp', tcpPort: 2217 },
      { sessionId: 's3', backend: 'com', comPort: 'CNCB0' },
      { sessionId: 's4', backend: 'com', comPort: 'CNCB0' },
    ]);
    expect(out.map((r) => r.sessionId)).toEqual(['s1', 's3']);
  });

  it('clamps numeric ranges and rejects non-array input', () => {
    expect(normalizeVirtualPorts(null)).toEqual([]);
    const [r] = normalizeVirtualPorts([{ sessionId: 's1', tcpPort: 99999, baudRate: 1 }]);
    expect(r.tcpPort).toBe(65535);
    expect(r.baudRate).toBe(300);
  });
});

describe('checkVspConflict', () => {
  const rules = [rule({ id: 'v1', sessionId: 's1', tcpPort: 2217 })];

  it('rejects empty and duplicate sessions', () => {
    expect(checkVspConflict(rules, rule({ id: 'v2', sessionId: '' }))).toBe('EMPTY_SESSION');
    expect(checkVspConflict(rules, rule({ id: 'v2', sessionId: 's1' }))).toBe('DUP_SESSION');
  });

  it('rejects duplicate tcp ports and invalid port numbers', () => {
    expect(checkVspConflict(rules, rule({ id: 'v2', sessionId: 's2', tcpPort: 2217 }))).toBe('DUP_TCP');
    expect(checkVspConflict(rules, rule({ id: 'v2', sessionId: 's2', tcpPort: 0 }))).toBe('BAD_TCP');
  });

  it('rejects missing / duplicated / identical com pair ends', () => {
    const base = { id: 'v2', sessionId: 's2', backend: 'com' as const };
    expect(checkVspConflict(rules, rule({ ...base, comPort: '' }))).toBe('EMPTY_COM');
    expect(checkVspConflict(rules, rule({ ...base, comPort: 'CNCB0', comPeerPort: 'CNCB0' }))).toBe('SAME_COM');
    const withCom = [...rules, rule({ id: 'v3', sessionId: 's3', backend: 'com', comPort: 'CNCB0' })];
    expect(checkVspConflict(withCom, rule({ ...base, comPort: 'CNCB0' }))).toBe('DUP_COM');
  });

  it('allows a valid distinct rule and ignores itself on edit', () => {
    expect(checkVspConflict(rules, rule({ id: 'v2', sessionId: 's2', tcpPort: 2218 }))).toBe('');
    expect(checkVspConflict(rules, rule({ id: 'v1', sessionId: 's1', tcpPort: 2217 }))).toBe('');
  });
});

describe('vspEndpoint', () => {
  it('describes both backends', () => {
    expect(vspEndpoint(rule({ tcpPort: 9000 }))).toBe('127.0.0.1:9000');
    expect(vspEndpoint(rule({ backend: 'com', comPort: 'CNCB0' }))).toBe('CNCB0');
  });
});

describe('vspStartBlock', () => {
  it('blocks empty session ids even when the probe says open', () => {
    expect(vspStartBlock(rule({ sessionId: '' }), () => true)).toBe('EMPTY_SESSION');
  });

  it('blocks a closed session and allows an open one', () => {
    expect(vspStartBlock(rule(), () => false)).toBe('SESSION_NOT_OPEN');
    expect(vspStartBlock(rule(), (id) => id === 's1')).toBe('');
  });

  it('only consults the mapped session', () => {
    const seen: string[] = [];
    const r = vspStartBlock(rule({ sessionId: 's9' }), (id) => { seen.push(id); return true; });
    expect(r).toBe('');
    expect(seen).toEqual(['s9']);
  });
});

describe('VSP_PROBE_MAGIC', () => {
  it('is a stable non-empty ASCII marker', () => {
    expect(VSP_PROBE_MAGIC.length).toBeGreaterThan(8);
    expect(/^[\x20-\x7e]+$/.test(VSP_PROBE_MAGIC)).toBe(true);
  });
});
