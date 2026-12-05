import { describe, expect, it } from 'vitest';
import type { AppInfo } from '../types';
import { CONTACT_EMAIL, REPOSITORY_URL, formatDiagnostics, isAppInfo } from './appInfo';

const full: AppInfo = {
  version: '1.9.2',
  productName: 'CommBridge',
  electron: '45.3.3',
  node: '22.20.0',
  chrome: '138.0.0.0',
  platform: 'win32',
  arch: 'x64',
  configPath: 'C:/app/commbridge.config.json',
  logDir: 'C:/app/logs',
};

describe('About diagnostics', () => {
  it('keeps public constants stable', () => {
    expect(CONTACT_EMAIL).toBe('commbridge@def.run');
    expect(REPOSITORY_URL).toBe('https://github.com/doobom/CommBridge');
  });

  it('renders a full AppInfo as six deterministic lines', () => {
    const lines = formatDiagnostics(full).split('\n');
    expect(lines).toHaveLength(6);
    expect(lines[0]).toBe('CommBridge 1.9.2');
    expect(lines[1]).toBe('Electron 45.3.3 / Node 22.20.0 / Chromium 138.0.0.0');
    expect(lines[2]).toBe('win32 x64');
    expect(lines[3]).toBe('Config: C:/app/commbridge.config.json');
    expect(lines[4]).toBe('Logs: C:/app/logs');
    expect(lines[5]).toBe('Contact: commbridge@def.run');
  });

  it('uses placeholders when runtime info has not arrived', () => {
    const text = formatDiagnostics(null);
    expect(text.split('\n')).toHaveLength(6);
    expect(text).toContain('CommBridge -');
    expect(text).toContain('Electron - / Node - / Chromium -');
    expect(text).toContain('Contact: commbridge@def.run');
  });

  it('keeps known fields and falls back only for missing or empty ones', () => {
    const text = formatDiagnostics({ version: '1.9.2', logDir: '' });
    expect(text).toContain('CommBridge 1.9.2');
    expect(text).toContain('Logs: -');
    expect(text).toContain('Electron -');
    expect(() => formatDiagnostics(undefined)).not.toThrow();
  });

  it('validates the AppInfo shape across the IPC boundary', () => {
    expect(isAppInfo(full)).toBe(true);
    const { logDir, ...partial } = full;
    void logDir;
    expect(isAppInfo(partial)).toBe(false);
    expect(isAppInfo(null)).toBe(false);
    expect(isAppInfo('1.9.2')).toBe(false);
    expect(isAppInfo({ ...full, arch: 64 })).toBe(false);
  });

  it('allows overriding the contact email without touching other lines', () => {
    const text = formatDiagnostics(full, 'support@example.com');
    expect(text).toContain('Contact: support@example.com');
    expect(text).toContain('CommBridge 1.9.2');
    expect(text).toContain('Logs: C:/app/logs');
  });
});
