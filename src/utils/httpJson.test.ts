import { describe, it, expect } from 'vitest';
import {
  collectJsonPaths,
  extractJsonSpan,
  jsonCondition,
  jsonPath,
  jsonValueToString,
  parseJsonFromBytes,
  parseJsonText,
  splitHttpMessage,
} from './httpJson';

const CRLF = String.fromCharCode(13, 10);
const enc = new TextEncoder();
const httpBytes = (body: string, extra = '') => enc.encode(
  `HTTP/1.1 200 OK${CRLF}Content-Type: application/json; charset=utf-8${CRLF}Content-Length: ${enc.encode(body).length}${CRLF}`
  + `${extra ? `${extra}${CRLF}` : ''}${CRLF}${body}`
);

describe('HTTP 响应体剥离', () => {
  it('标准响应：状态行 / 头 / body 分离，完整性按 Content-Length 判定', () => {
    const body = '{"code":0,"data":{"token":"abc"}}';
    const info = splitHttpMessage(httpBytes(body));
    expect(info.isHttp).toBe(true);
    expect(info.statusLine).toBe('HTTP/1.1 200 OK');
    expect(info.headers['content-type']).toContain('application/json');
    expect(info.bodyText).toBe(body);
    expect(info.contentLength).toBe(enc.encode(body).length);
    expect(info.complete).toBe(true);
    expect(info.warning).toBeUndefined();
  });

  it('UTF-8 中文 body：字节偏移不错位', () => {
    const body = '{"msg":"设备在线"}';
    const info = splitHttpMessage(httpBytes(body));
    expect(info.bodyText).toBe(body);
    expect(info.complete).toBe(true);
  });

  it('body 未到齐 / 头未到齐都能识别', () => {
    const body = '{"a":1}';
    const full = httpBytes(body);
    const cut = full.subarray(0, full.length - 3);
    expect(splitHttpMessage(cut).warning).toBe('BODY_INCOMPLETE');
    const headOnly = enc.encode(`HTTP/1.1 200 OK${CRLF}Content-Type: application/json${CRLF}`);
    expect(splitHttpMessage(headOnly).warning).toBe('HEADERS_INCOMPLETE');
  });

  it('chunked / gzip 明确标记不支持，不静默误解析', () => {
    expect(splitHttpMessage(httpBytes('{}', 'Transfer-Encoding: chunked')).warning).toBe('CHUNKED_UNSUPPORTED');
    expect(splitHttpMessage(httpBytes('{}', 'Content-Encoding: gzip')).warning).toBe('ENCODING_UNSUPPORTED');
  });

  it('非 HTTP 报文按纯文本处理', () => {
    const info = splitHttpMessage(enc.encode('{"a":1}'));
    expect(info.isHttp).toBe(false);
    expect(info.bodyText).toBe('{"a":1}');
  });

  it('parseJsonFromBytes：剥离与不剥离两条路径', () => {
    const body = '{"a":1}';
    const stripped = parseJsonFromBytes(httpBytes(body), true);
    expect(stripped.json.ok).toBe(true);
    expect((stripped.json.value as any).a).toBe(1);
    const raw = parseJsonFromBytes(httpBytes(body), false);
    expect(raw.json.ok).toBe(true); // 整段里能截出 JSON 片段
    expect(raw.json.extracted).toBe(true);
  });
});

describe('JSON 文本解析', () => {
  it('纯 JSON / BOM / 夹杂前后文本', () => {
    expect((parseJsonText(' {"a":1} ').value as any).a).toBe(1);
    expect((parseJsonText('\uFEFF{"a":1}').value as any).a).toBe(1);
    const mixed = parseJsonText('OK\r\n{"a":1}\r\nEND');
    expect(mixed.ok).toBe(true);
    expect(mixed.extracted).toBe(true);
    expect(extractJsonSpan('prefix {"x":"}"} suffix')).toBe('{"x":"}"}');
  });

  it('空 / 非法 / 超大明确返回错误码', () => {
    expect(parseJsonText('').error).toBe('EMPTY');
    expect(parseJsonText('not json').error).toBe('INVALID_JSON');
    expect(parseJsonText('x'.repeat(1024 * 1024 + 1)).error).toBe('TOO_LARGE');
  });
});

describe('JSON 路径与条件', () => {
  const obj = { code: 0, data: { token: 'abc', items: [{ id: 7 }, { id: 8 }] }, ok: true };

  it('点路径 / 数组下标 / 根路径 / 未命中', () => {
    expect(jsonPath(obj, '$.data.token')).toEqual({ found: true, value: 'abc' });
    expect(jsonPath(obj, 'data.items[1].id')).toEqual({ found: true, value: 8 });
    expect(jsonPath(obj, '$[0].id')).toEqual({ found: false });
    expect(jsonPath(obj, '$').value).toBe(obj);
    expect(jsonPath(obj, '$.nope').found).toBe(false);
    expect(jsonPath(obj, '').found).toBe(false);
  });

  it('值转字符串与条件匹配', () => {
    expect(jsonValueToString(null)).toBe('null');
    expect(jsonValueToString(obj.data)).toBe('{"token":"abc","items":[{"id":7},{"id":8}]}');
    expect(jsonCondition(true, 0, '')).toBe(true);
    expect(jsonCondition(true, 0, '0')).toBe(true);
    expect(jsonCondition(true, 0, '!=1')).toBe(true);
    expect(jsonCondition(false, undefined, '')).toBe(false);
  });

  it('collectJsonPaths 生成的路径都能被 jsonPath 解析', () => {
    const paths = collectJsonPaths(obj);
    expect(paths).toContain('$.data.token');
    expect(paths).toContain('$.data.items[0].id');
    for (const p of paths) expect(jsonPath(obj, p).found).toBe(true);
  });
});
