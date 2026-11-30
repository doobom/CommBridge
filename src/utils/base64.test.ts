import { describe, it, expect } from 'vitest';
import { bytesToBase64, base64ToBytes } from './base64';

describe('base64 (browser-safe, no Buffer)', () => {
  it('round-trips arbitrary bytes', () => {
    const data = new Uint8Array([0, 1, 2, 127, 128, 255, 254]);
    const b64 = bytesToBase64(data);
    expect(base64ToBytes(b64)).toEqual(data);
  });

  it('handles large buffers (>chunk size) without data loss', () => {
    const data = new Uint8Array(70000).map((_, i) => i & 0xff);
    expect(base64ToBytes(bytesToBase64(data))).toEqual(data);
  });

  it('matches the known "Hello" vector', () => {
    expect(bytesToBase64(new Uint8Array([72, 101, 108, 108, 111]))).toBe('SGVsbG8=');
  });
});
