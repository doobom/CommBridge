/**
 * RFC 2217 «Telnet Com Port Control Option» 纯函数层。
 *
 * 权威定义（rfc-editor.org/rfc/rfc2217）：
 *  - COM-PORT-OPTION = 44；客户端命令码 1..12，服务端响应码 = 命令码 + 100。
 *  - NOTIFY-MODEMSTATE 值字节：bit7 DCD、bit6 RI、bit5 DSR、bit4 CTS，
 *    bit3..0 为对应的 delta / 边沿标志。
 *  - NOTIFY-LINESTATE 值字节 bit4 = Break-detect Error。
 *
 * 本模块只负责字节编解码与流式解析，不涉及 socket / serialport，便于单测。
 */
export const IAC = 255;
export const WILL = 251;
export const WONT = 252;
export const DO = 253;
export const DONT = 254;
export const SB = 250;
export const SE = 240;
export const COM_PORT_OPTION = 44;
export const SERVER_OFFSET = 100;

export const CP = {
  SIGNATURE: 0,
  SET_BAUDRATE: 1,
  SET_DATASIZE: 2,
  SET_PARITY: 3,
  SET_STOPSIZE: 4,
  SET_CONTROL: 5,
  NOTIFY_LINESTATE: 6,
  NOTIFY_MODEMSTATE: 7,
  FLOWCONTROL_SUSPEND: 8,
  FLOWCONTROL_RESUME: 9,
  SET_LINESTATE_MASK: 10,
  SET_MODEMSTATE_MASK: 11,
  PURGE_DATA: 12,
} as const;

/** NOTIFY-MODEMSTATE / SET-MODEMSTATE-MASK 的位定义 */
export const MODEM_BIT = {
  DCD: 0x80,
  RI: 0x40,
  DSR: 0x20,
  CTS: 0x10,
  DELTA_DCD: 0x08,
  TRAILING_RING: 0x04,
  DELTA_DSR: 0x02,
  DELTA_CTS: 0x01,
} as const;

export const LINESTATE_BREAK = 0x10;

export interface ModemBits {
  dcd?: boolean | null;
  ri?: boolean | null;
  dsr?: boolean | null;
  cts?: boolean | null;
}

export interface ComPortCommand {
  code: number;
  args: number[];
}

export interface Negotiation {
  verb: number;
  option: number;
}

export interface ParsedChunk {
  data: Uint8Array;
  commands: ComPortCommand[];
  negotiations: Negotiation[];
}

/** 把调制解调器状态位打包成 RFC 2217 的一个值字节；null（驱动不支持）按低电平处理。 */
export function modemStateByte(bits: ModemBits): number {
  let v = 0;
  if (bits.dcd) v |= MODEM_BIT.DCD;
  if (bits.ri) v |= MODEM_BIT.RI;
  if (bits.dsr) v |= MODEM_BIT.DSR;
  if (bits.cts) v |= MODEM_BIT.CTS;
  return v & 0xff;
}

export function parseModemStateByte(v: number): Required<ModemBits> {
  return {
    dcd: !!(v & MODEM_BIT.DCD),
    ri: !!(v & MODEM_BIT.RI),
    dsr: !!(v & MODEM_BIT.DSR),
    cts: !!(v & MODEM_BIT.CTS),
  };
}

/** 普通数据流里的 0xFF 必须双写，否则会被客户端当成 IAC。 */
export function escapeData(bytes: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (const b of bytes) {
    out.push(b);
    if (b === IAC) out.push(IAC);
  }
  return Uint8Array.from(out);
}

function escapedArgs(args: number[]): number[] {
  const out: number[] = [];
  for (const a of args) {
    const v = a & 0xff;
    out.push(v);
    if (v === IAC) out.push(IAC);
  }
  return out;
}

/** 构造 IAC SB 44 <code> <args...> IAC SE；args 内的 0xFF 会被转义。 */
export function buildSuboption(code: number, args: number[] = []): Uint8Array {
  return Uint8Array.from([IAC, SB, COM_PORT_OPTION, code & 0xff, ...escapedArgs(args), IAC, SE]);
}

/** 服务端对客户端命令的确认：命令码 + 100。 */
export function buildServerResponse(code: number, args: number[] = []): Uint8Array {
  return buildSuboption(code + SERVER_OFFSET, args);
}

export function buildServerWill(): Uint8Array {
  return Uint8Array.from([IAC, WILL, COM_PORT_OPTION]);
}

export function buildServerNotifyModemState(bits: ModemBits): Uint8Array {
  return buildSuboption(CP.NOTIFY_MODEMSTATE + SERVER_OFFSET, [modemStateByte(bits)]);
}

export function buildServerNotifyLineState(value: number): Uint8Array {
  return buildSuboption(CP.NOTIFY_LINESTATE + SERVER_OFFSET, [value & 0xff]);
}

/**
 * 流式 Telnet 解析器。跨 TCP 分片的不完整 IAC / SB 序列会留在内部缓冲里，
 * 下次 push 时继续解析，避免半条命令被当成数据转发。
 */
export class TelnetParser {
  private pending: number[] = [];

  push(chunk: Uint8Array): ParsedChunk {
    for (const b of chunk) this.pending.push(b);
    const data: number[] = [];
    const commands: ComPortCommand[] = [];
    const negotiations: Negotiation[] = [];
    const p = this.pending;
    let i = 0;

    while (i < p.length) {
      const b = p[i];
      if (b !== IAC) {
        data.push(b);
        i += 1;
        continue;
      }
      if (i + 1 >= p.length) break;
      const n = p[i + 1];
      if (n === IAC) {
        data.push(IAC);
        i += 2;
        continue;
      }
      if (n === SB) {
        const payload: number[] = [];
        let j = i + 2;
        let done = false;
        while (j + 1 < p.length) {
          if (p[j] === IAC && p[j + 1] === SE) {
            j += 2;
            done = true;
            break;
          }
          if (p[j] === IAC && p[j + 1] === IAC) {
            payload.push(IAC);
            j += 2;
            continue;
          }
          payload.push(p[j]);
          j += 1;
        }
        if (!done) break;
        i = j;
        if (payload[0] === COM_PORT_OPTION && payload.length >= 2) {
          commands.push({ code: payload[1], args: payload.slice(2) });
        }
        continue;
      }
      if (n === WILL || n === WONT || n === DO || n === DONT) {
        if (i + 2 >= p.length) break;
        negotiations.push({ verb: n, option: p[i + 2] });
        i += 3;
        continue;
      }
      // 其它两字节 Telnet 命令（NOP / DM / GA 等）与端口数据无关，直接跳过
      i += 2;
    }

    this.pending = p.slice(i);
    return { data: Uint8Array.from(data), commands, negotiations };
  }

  /** 连接关闭 / 重置时清空残留分片 */
  reset(): void {
    this.pending = [];
  }
}
