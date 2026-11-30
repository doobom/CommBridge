import { describe, expect, it } from 'vitest';
import {
  buildServerNotifyLineState, buildServerNotifyModemState, buildServerResponse,
  buildServerWill, buildSuboption, COM_PORT_OPTION, CP, DONT, DO, escapeData,
  IAC, LINESTATE_BREAK, MODEM_BIT, modemStateByte, parseModemStateByte, SB, SE,
  TelnetParser, WILL,
} from './rfc2217';

const u8 = (...v: number[]) => Uint8Array.from(v);

describe('RFC 2217 modem state bits', () => {
  it('packs DCD / RI / DSR / CTS into the RFC bit positions', () => {
    expect(modemStateByte({ dcd: true, ri: false, dsr: true, cts: null }))
      .toBe(MODEM_BIT.DCD | MODEM_BIT.DSR);
    expect(modemStateByte({ dcd: true, ri: true, dsr: true, cts: true })).toBe(0xf0);
    expect(modemStateByte({})).toBe(0);
  });

  it('parses a modem state byte back', () => {
    expect(parseModemStateByte(MODEM_BIT.RI | MODEM_BIT.CTS)).toEqual({
      dcd: false, ri: true, dsr: false, cts: true,
    });
  });

  it('builds server notifications with code + 100', () => {
    const n = [...buildServerNotifyModemState({ dcd: true, cts: true })];
    expect(n).toEqual([IAC, SB, COM_PORT_OPTION, CP.NOTIFY_MODEMSTATE + 100, MODEM_BIT.DCD | MODEM_BIT.CTS, IAC, SE]);
    expect([...buildServerNotifyLineState(LINESTATE_BREAK)]).toEqual([
      IAC, SB, COM_PORT_OPTION, CP.NOTIFY_LINESTATE + 100, LINESTATE_BREAK, IAC, SE,
    ]);
    expect([...buildServerWill()]).toEqual([IAC, WILL, COM_PORT_OPTION]);
  });
});

describe('RFC 2217 byte framing', () => {
  it('escapes 0xFF in plain data', () => {
    expect([...escapeData(u8(0x41, 0xff, 0x42))]).toEqual([0x41, 0xff, 0xff, 0x42]);
  });

  it('escapes 0xFF inside subnegotiation arguments', () => {
    expect([...buildSuboption(CP.SET_BAUDRATE, [0xff, 0x01])]).toEqual([
      IAC, SB, COM_PORT_OPTION, CP.SET_BAUDRATE, 0xff, 0xff, 0x01, IAC, SE,
    ]);
  });

  it('server response uses command code + 100', () => {
    expect([...buildServerResponse(CP.SET_DATASIZE, [8])]).toEqual([
      IAC, SB, COM_PORT_OPTION, 102, 8, IAC, SE,
    ]);
  });
});

describe('TelnetParser', () => {
  it('passes plain bytes through as data', () => {
    const p = new TelnetParser();
    const r = p.push(u8(0x01, 0x03, 0x00));
    expect([...r.data]).toEqual([0x01, 0x03, 0x00]);
    expect(r.commands).toHaveLength(0);
  });

  it('unescapes IAC IAC into a single 0xFF data byte', () => {
    const p = new TelnetParser();
    expect([...p.push(u8(0x41, IAC, IAC, 0x42)).data]).toEqual([0x41, 0xff, 0x42]);
  });

  it('extracts COM-PORT-OPTION commands', () => {
    const p = new TelnetParser();
    const r = p.push(u8(0xaa, ...buildSuboption(CP.SET_BAUDRATE, [0, 0, 0x25, 0x80]), 0xbb));
    expect([...r.data]).toEqual([0xaa, 0xbb]);
    expect(r.commands).toEqual([{ code: CP.SET_BAUDRATE, args: [0, 0, 0x25, 0x80] }]);
  });

  it('handles a subnegotiation split across TCP chunks', () => {
    const p = new TelnetParser();
    const cmd = buildSuboption(CP.SET_CONTROL, [5]);
    const first = p.push(cmd.subarray(0, 5));
    expect(first.commands).toHaveLength(0);
    expect(first.data.length).toBe(0);
    const second = p.push(cmd.subarray(5));
    expect(second.commands).toEqual([{ code: CP.SET_CONTROL, args: [5] }]);
  });

  it('handles a trailing IAC split across chunks', () => {
    const p = new TelnetParser();
    expect([...p.push(u8(0x41, IAC)).data]).toEqual([0x41]);
    expect([...p.push(u8(IAC)).data]).toEqual([0xff]);
  });

  it('reports Telnet option negotiations', () => {
    const p = new TelnetParser();
    const r = p.push(u8(IAC, DO, COM_PORT_OPTION, IAC, DONT, 24));
    expect(r.negotiations).toEqual([
      { verb: DO, option: COM_PORT_OPTION },
      { verb: DONT, option: 24 },
    ]);
  });

  it('ignores subnegotiations for other Telnet options', () => {
    const p = new TelnetParser();
    const r = p.push(u8(IAC, SB, 24, 1, IAC, SE));
    expect(r.commands).toHaveLength(0);
  });

  it('reset drops incomplete buffered sequences', () => {
    const p = new TelnetParser();
    p.push(u8(IAC, SB, COM_PORT_OPTION, CP.SET_CONTROL));
    p.reset();
    expect(p.push(u8(0x41)).data).toEqual(u8(0x41));
  });
});
