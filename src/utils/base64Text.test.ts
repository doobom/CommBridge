import { describe, it, expect } from 'vitest';
import {
  base64TextToBytes,
  base64ToUtf8,
  bytesToBase64Text,
  bytesToHexText,
  hexTextToBytes,
  utf8ToBase64,
} from './base64Text';

const CRLF = String.fromCharCode(13, 10);

describe('Base64 编解码小工具', () => {
  it('ASCII 与中文 UTF-8 往返', () => {
    expect(utf8ToBase64('ABC')).toBe('QUJD');
    expect(base64ToUtf8('QUJD')).toBe('ABC');
    const cn = '设备在线 ABC';
    expect(base64ToUtf8(utf8ToBase64(cn))).toBe(cn);
  });

  it('URL-safe 变体把 + / 映射成 - _', () => {
    const bytes = Uint8Array.from([0xfb, 0xfb, 0xfb]);
    expect(bytesToBase64Text(bytes)).toBe('+/v7');
    expect(bytesToBase64Text(bytes, { variant: 'url' })).toBe('-_v7');
    expect([...base64TextToBytes('-_v7', { variant: 'url' })]).toEqual([0xfb, 0xfb, 0xfb]);
  });

  it('去 padding 输出且能反向解码', () => {
    expect(bytesToBase64Text(Uint8Array.from([0x41]), { padding: false })).toBe('QQ');
    expect([...base64TextToBytes('QQ', { padding: false })]).toEqual([0x41]);
    // 开着 padding 校验时，长度非 4 倍数必须明确报错
    expect(() => base64TextToBytes('QQ', { padding: true })).toThrow('INVALID_LENGTH');
  });

  it('MIME 每 76 字符折行，解码时忽略空白还原', () => {
    const raw = 'a'.repeat(200);
    const wrapped = utf8ToBase64(raw, { mimeWrap: true });
    expect(wrapped).toContain(CRLF);
    expect(wrapped.split(CRLF).every((line) => line.length <= 76)).toBe(true);
    expect(base64ToUtf8(wrapped)).toBe(raw);
  });

  it('非法字符 / 非法长度明确报错', () => {
    expect(() => base64TextToBytes('QUJD!')).toThrow('INVALID_BASE64');
    expect(() => base64TextToBytes('QQQ')).toThrow('INVALID_LENGTH');
    expect(() => base64TextToBytes('-_v7')).toThrow('INVALID_BASE64'); // 标准变体不接受 url-safe 字符
  });

  it('解码结果不是合法 UTF-8 时提示，可切 HEX 查看原始字节', () => {
    const b64 = bytesToBase64Text(Uint8Array.from([0xff, 0xfe]));
    expect(() => base64ToUtf8(b64)).toThrow('INVALID_UTF8');
    expect(bytesToHexText(base64TextToBytes(b64))).toBe('FF FE');
  });

  it('HEX 输入 / 输出', () => {
    expect([...hexTextToBytes('0x01 02 AB')]).toEqual([1, 2, 0xab]);
    expect([...hexTextToBytes('0102,AB')]).toEqual([1, 2, 0xab]);
    expect(bytesToHexText(Uint8Array.from([1, 2, 0xab]))).toBe('01 02 AB');
    expect(() => hexTextToBytes('ABC')).toThrow('INVALID_HEX');
    expect(() => hexTextToBytes('ZZ')).toThrow('INVALID_HEX');
  });
});
