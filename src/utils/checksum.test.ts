import { describe, it, expect } from 'vitest';
import { computeChecksumByName, computeChecksum } from './checksum';

const ASC = (s: string) => new Uint8Array([...s].map((c) => c.charCodeAt(0)));

describe('checksum algorithms', () => {
  it('SUM8 of "123456789" = 0xDD', () => {
    expect(computeChecksum('sum8', ASC('123456789'))).toBe(0xdd);
  });

  it('XOR of "123456789" = 0x31', () => {
    expect(computeChecksum('xor', ASC('123456789'))).toBe(0x31);
  });

  it('CRC16/MODBUS of "123456789" = 0x4B37', () => {
    expect(computeChecksumByName('CRC16_MODBUS', ASC('123456789'))).toBe(0x4b37);
    expect(computeChecksumByName('crc16-modbus', ASC('123456789'))).toBe(0x4b37);
  });

  it('CRC16 (ARC, init 0) of "123456789" = 0xBB3D', () => {
    expect(computeChecksumByName('CRC16', ASC('123456789'))).toBe(0xbb3d);
  });

  it('CRC16/CCITT of "123456789" = 0x29B1', () => {
    expect(computeChecksumByName('CRC16_CCITT', ASC('123456789'))).toBe(0x29b1);
  });

  it('CRC8-MAXIM of "123456789" = 0xA1', () => {
    expect(computeChecksumByName('CRC8_MAXIM', ASC('123456789'))).toBe(0xa1);
  });

  it('CRC32 of "123456789" = 0xCBF43926', () => {
    expect(computeChecksumByName('CRC32', ASC('123456789'))).toBe(0xcbf43926);
  });

  it('unknown algorithm returns null', () => {
    expect(computeChecksumByName('NOPE', ASC('x'))).toBeNull();
  });

  it('ignores case and dashes in algorithm names', () => {
    expect(computeChecksumByName('crc16_modbus', ASC('123456789'))).toBe(0x4b37);
    expect(computeChecksumByName('CRC16-MODBUS', ASC('123456789'))).toBe(0x4b37);
  });
});
