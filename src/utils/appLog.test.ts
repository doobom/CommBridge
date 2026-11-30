import { describe, expect, it } from 'vitest';
import type { AppLogEntry } from '../types';
import {
  LOG_MAX_FILE_BYTES,
  REDACTED,
  filterLogEntries,
  formatLogText,
  fromJsonl,
  isAppLogFile,
  isExpiredLog,
  logFileName,
  makeLogId,
  nextLogFileName,
  normalizeLogEntry,
  parseLogFileDay,
  sanitizeLogText,
  toJsonl,
} from './appLog';

const TS = new Date(2026, 10, 19, 12, 30, 0, 0).getTime(); // 本地时间 2026-11-19 12:30
const DAY = new Date(2026, 10, 19, 0, 0, 0, 0).getTime();

const entry = (patch: Partial<AppLogEntry> = {}): AppLogEntry => ({
  id: 'e1', ts: TS, level: 'error', source: 'connection',
  message: '串口打开失败', ...patch,
});

describe('日志脱敏', () => {
  it('隐藏 URL 中的 user:password@', () => {
    const s = sanitizeLogText('connect failed: mqtt://admin:p@ssw0rd@10.0.0.1:1883');
    expect(s).toContain(REDACTED);
    expect(s).not.toContain('p@ssw0rd');
    expect(s).toContain('10.0.0.1:1883'); // 主机与端口保留，便于定位
  });

  it('隐藏序列化配置对象里的 password / token 字段', () => {
    const s = sanitizeLogText('{"password":"s3cret","token":"abcdef","api_key":"zzz"}');
    expect(s).toContain(REDACTED);
    expect(s).not.toContain('s3cret');
    expect(s).not.toContain('abcdef');
    expect(s).not.toContain('zzz');
  });

  it('隐藏 key=value 形式的密钥', () => {
    const s = sanitizeLogText('client_secret=abcd1234&foo=ok');
    expect(s).toContain(REDACTED);
    expect(s).not.toContain('abcd1234');
    expect(s).toContain('foo=ok');
  });

  it('隐藏连续 HEX 报文与 \\xHH 长串', () => {
    expect(sanitizeLogText('RX: AA 55 01 02 03 04 05 06 07 08')).not.toContain('AA 55 01');
    expect(sanitizeLogText('bad frame \\xAA\\x55\\x01\\x02\\x03\\x04\\x05\\x06')).toContain(REDACTED);
  });

  it('隐藏跨 IPC 的 base64 报文本体', () => {
    const s = sanitizeLogText('payload ' + 'A'.repeat(80));
    expect(s).toContain(REDACTED);
    expect(s).not.toContain('A'.repeat(64));
  });

  it('隐藏证书 / 私钥文件路径', () => {
    const s = sanitizeLogText('read C:\\certs\\client.key failed');
    expect(s).toContain(REDACTED);
    expect(s).not.toContain('client.key');
  });

  it('归一控制字符并截断超长文本', () => {
    expect(sanitizeLogText('a\nb\tc')).toBe('a b c');
    // 用中文重复串专测截断：纯 ASCII 长串会先被 base64 脱敏规则整段替换
    const long = sanitizeLogText('错'.repeat(3000));
    expect(long.length).toBe(1201);
    expect(long.endsWith('…')).toBe(true);
  });

  it('普通错误信息不被改写，且兼容 Error / null / 对象', () => {
    expect(sanitizeLogText('Error: port busy')).toBe('Error: port busy');
    expect(sanitizeLogText(new Error('boom'))).toContain('boom');
    expect(sanitizeLogText(null)).toBe('');
    expect(sanitizeLogText({ code: 5 })).toBe('{"code":5}');
  });
});

describe('条目规整与 JSONL', () => {
  it('合法条目字段完整保留', () => {
    const e = normalizeLogEntry(entry({ stack: 'at f()', sessionId: 's_1', context: 'EACCES' }));
    expect(e).toEqual(entry({ stack: 'at f()', sessionId: 's_1', context: 'EACCES' }));
  });

  it('非法级别 / 来源回退到安全默认值', () => {
    const e = normalizeLogEntry({ level: 'debug' as any, source: 'hack' as any, message: 'x' } as any);
    expect(e.level).toBe('error');
    expect(e.source).toBe('renderer');
  });

  it('空消息、非法时间戳都能兜住', () => {
    expect(normalizeLogEntry({ message: '' }).message).toBeTruthy();
    expect(normalizeLogEntry({ ts: NaN, message: 'x' }, TS).ts).toBe(TS);
    expect(normalizeLogEntry(null, TS).id).toBeTruthy();
  });

  it('toJsonl 是单行且 fromJsonl 可无损还原', () => {
    const line = toJsonl(entry({ stack: 'a\nb' }));
    expect(line.trim().split('\n')).toHaveLength(1); // 堆栈换行已转义
    expect(fromJsonl(line)).toEqual(entry({ stack: 'a b' }));
  });

  it('坏行返回 null，不拖垮整份日志读取', () => {
    expect(fromJsonl('')).toBeNull();
    expect(fromJsonl('{not json')).toBeNull();
    expect(fromJsonl('{"foo":1}')).toBeNull();
  });

  it('同一毫秒内生成的 ID 不重复', () => {
    const ids = new Set(Array.from({ length: 200 }, () => makeLogId(TS)));
    expect(ids.size).toBe(200);
  });
});

describe('按天命名与轮转', () => {
  it('文件名按本地日期，分片用 .N.log', () => {
    expect(logFileName(TS)).toBe('commbridge-2026-11-19.log');
    expect(logFileName(TS, 2)).toBe('commbridge-2026-11-19.2.log');
  });

  it('只认本应用的日志文件', () => {
    expect(isAppLogFile('commbridge-2026-11-19.log')).toBe(true);
    expect(isAppLogFile('commbridge-2026-11-19.3.log')).toBe(true);
    expect(isAppLogFile('other.log')).toBe(false);
    expect(isAppLogFile('commbridge-2026-13-99.log')).toBe(false);
    expect(parseLogFileDay('commbridge-2026-11-19.1.log')).toBe(DAY);
    expect(parseLogFileDay('notes.txt')).toBeNull();
  });

  it('超过保留期才判定过期，且不碰陌生文件', () => {
    expect(isExpiredLog('commbridge-2026-11-19.log', DAY, 14)).toBe(false);
    expect(isExpiredLog('commbridge-2026-11-06.log', DAY, 14)).toBe(false); // 13 天前 -> 仍在保留期
    expect(isExpiredLog('commbridge-2026-11-05.log', DAY, 14)).toBe(true); // 恰好 14 天前 -> 过期
    expect(isExpiredLog('notes.txt', DAY, 14)).toBe(false);
  });

  it('首次写入 / 未满 / 超限切下一个分片', () => {
    expect(nextLogFileName(TS, [])).toBe('commbridge-2026-11-19.log');
    expect(nextLogFileName(TS, [{ name: 'commbridge-2026-11-19.log', size: 100 }]))
      .toBe('commbridge-2026-11-19.log');
    expect(nextLogFileName(TS, [{ name: 'commbridge-2026-11-19.log', size: LOG_MAX_FILE_BYTES }]))
      .toBe('commbridge-2026-11-19.1.log');
    expect(nextLogFileName(TS, [
      { name: 'commbridge-2026-11-19.log', size: LOG_MAX_FILE_BYTES },
      { name: 'commbridge-2026-11-19.1.log', size: 10 },
    ])).toBe('commbridge-2026-11-19.1.log');
    expect(nextLogFileName(TS, [
      { name: 'commbridge-2026-11-19.log', size: LOG_MAX_FILE_BYTES },
      { name: 'commbridge-2026-11-19.1.log', size: LOG_MAX_FILE_BYTES },
    ])).toBe('commbridge-2026-11-19.2.log');
  });
});

describe('抽屉筛选与文本导出', () => {
  const list: AppLogEntry[] = [
    entry({ id: 'a', level: 'crash', source: 'main', message: '主进程未捕获异常' }),
    entry({ id: 'b', level: 'error', source: 'connection', message: '串口打开失败', stack: 'at Serial.open', sessionId: 's_9' }),
    entry({ id: 'c', level: 'warn', source: 'config', message: '配置读取失败' }),
  ];

  it('按级别筛选', () => {
    expect(filterLogEntries(list, 'crash', '').map((e) => e.id)).toEqual(['a']);
    expect(filterLogEntries(list, 'all', '').map((e) => e.id)).toEqual(['a', 'b', 'c']);
  });

  it('关键词可命中消息 / 堆栈 / 来源 / 会话', () => {
    expect(filterLogEntries(list, 'all', '串口').map((e) => e.id)).toEqual(['b']);
    expect(filterLogEntries(list, 'all', 'Serial.open').map((e) => e.id)).toEqual(['b']);
    expect(filterLogEntries(list, 'all', 's_9').map((e) => e.id)).toEqual(['b']);
    expect(filterLogEntries(list, 'all', 'config').map((e) => e.id)).toEqual(['c']);
    expect(filterLogEntries(list, 'all', '  ')).toHaveLength(3);
  });

  it('导出文本含时间、级别、消息、会话与堆栈，并说明脱敏', () => {
    const text = formatLogText([list[0], list[1]]);
    expect(text).toContain('共 2 条');
    expect(text).toContain('[CRASH]');
    expect(text).toContain('主进程未捕获异常');
    expect(text).toContain('[ERROR]');
    expect(text).toContain('s_9');
    expect(text).toContain('at Serial.open');
    expect(text).toContain('脱敏');
    expect(text.endsWith('\n')).toBe(true);
  });
});
