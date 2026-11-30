import { describe, expect, it } from 'vitest';
import type { MqttConfig, PersistedConfig } from '../types';
import { WORKSPACE_KIND, exportWorkspace, parseWorkspace, stripSecrets } from './workspace';

function cfg(): PersistedConfig {
  return {
    version: 1,
    sessions: [
      { id: 's1', kind: 'serial', name: 'COM1', config: { path: 'COM1', baudRate: 9600 } as any },
      {
        id: 's2', kind: 'mqtt-client', name: 'MQTT',
        config: { type: 'mqtt-client', url: 'mqtt://x', password: 's3cret' } as MqttConfig,
      },
    ],
    forwardRules: [], quick: [], history: ['AA'], theme: 'dark',
  };
}

describe('工作区快照', () => {
  it('默认导出剔除 MQTT 密码，但保留其它字段', () => {
    const text = exportWorkspace(cfg(), false);
    const file = JSON.parse(text);
    expect(file.kind).toBe(WORKSPACE_KIND);
    expect(file.config.sessions[1].config.password).toBe('');
    expect(file.config.sessions[0].config.path).toBe('COM1');
    expect(file.config.history).toEqual(['AA']);
  });

  it('显式包含密钥时保留密码', () => {
    const file = JSON.parse(exportWorkspace(cfg(), true));
    expect(file.config.sessions[1].config.password).toBe('s3cret');
  });

  it('stripSecrets 返回被剔除的条数且不修改原对象', () => {
    const src = cfg();
    const r = stripSecrets(src);
    expect(r.count).toBe(1);
    expect((src.sessions[1].config as MqttConfig).password).toBe('s3cret');
  });

  it('导出的快照可完整回读', () => {
    const r = parseWorkspace(exportWorkspace(cfg(), false));
    expect(r.ok).toBe(true);
    expect(r.sessions).toBe(2);
    expect(r.config?.sessions[0].config).toMatchObject({ path: 'COM1', baudRate: 9600 });
    expect(r.secretsOmitted).toBe(1);
  });

  it('兼容裸 commbridge.config.json', () => {
    const r = parseWorkspace(JSON.stringify(cfg()));
    expect(r.ok).toBe(true);
    expect(r.sessions).toBe(2);
  });

  it('补齐全套默认值，缺失字段不会带 undefined 进运行期', () => {
    const r = parseWorkspace(JSON.stringify({ sessions: [{ id: 'x', kind: 'serial', name: 'X', config: {} }] }));
    expect(r.ok).toBe(true);
    const c = r.config!.sessions[0].config as any;
    expect(c.baudRate).toBe(9600);
    expect(c.dataBits).toBe(8);
    expect(c.flowControl).toBe('none');
    expect(r.config!.autoFrameTimeoutMs).toBe(80);
    expect(r.config!.frameGapMs).toBe(80);
  });

  it('非法 JSON / 结构给出明确错误码', () => {
    expect(parseWorkspace('{oops').error).toBe('BAD_JSON');
    expect(parseWorkspace('[]').error).toBe('BAD_SHAPE');
    expect(parseWorkspace('{"foo":1}').error).toBe('BAD_CONFIG');
  });

  it('重复 id 会重命名而不是互相覆盖数据缓冲', () => {
    const r = parseWorkspace(JSON.stringify({
      sessions: [
        { id: 'same', kind: 'udp', name: 'A', config: {} },
        { id: 'same', kind: 'udp', name: 'B', config: {} },
      ],
    }));
    expect(r.ok).toBe(true);
    expect(r.config!.sessions.map((s) => s.id)).toEqual(['same', 'same_1']);
    expect(r.warnings).toContain('DUP_ID');
  });

  it('导出 / 导入往返保留虚拟串口映射并规整字段', () => {
    const src = cfg();
    src.virtualPorts = [
      { id: 'vsp-1', sessionId: 's1', backend: 'tcp', enabled: true, comPort: '', comPeerPort: '', baudRate: 9600, tcpPort: 2217, localOnly: true, targetPeer: '' },
      { id: 'vsp-2', sessionId: 's2', backend: 'com', enabled: false, comPort: 'COM11', comPeerPort: 'COM10', baudRate: 115200, tcpPort: 2217, localOnly: false, targetPeer: 'peer-a' },
    ];
    const r = parseWorkspace(exportWorkspace(src, false));
    expect(r.ok).toBe(true);
    expect(r.config?.virtualPorts).toHaveLength(2);
    expect(r.config?.virtualPorts?.[0]).toMatchObject({ id: 'vsp-1', sessionId: 's1', backend: 'tcp', tcpPort: 2217, enabled: true });
    expect(r.config?.virtualPorts?.[1]).toMatchObject({ backend: 'com', comPort: 'COM11', comPeerPort: 'COM10', baudRate: 115200, localOnly: false });
    expect(r.warnings).not.toContain('SKIP_VSP');
  });

  it('剔除指向已失效会话的虚拟串口规则', () => {
    const src = cfg();
    src.virtualPorts = [
      { id: 'a', sessionId: 's1', backend: 'tcp', enabled: true, comPort: '', comPeerPort: '', baudRate: 9600, tcpPort: 2217, localOnly: true, targetPeer: '' },
      { id: 'b', sessionId: 'ghost', backend: 'tcp', enabled: true, comPort: '', comPeerPort: '', baudRate: 9600, tcpPort: 2218, localOnly: true, targetPeer: '' },
    ];
    const r = parseWorkspace(exportWorkspace(src, false));
    expect(r.config?.virtualPorts?.map((v) => v.id)).toEqual(['a']);
    expect(r.warnings).toContain('SKIP_VSP');
  });

  it('旧快照无 virtualPorts 字段时补为空数组', () => {
    const r = parseWorkspace(JSON.stringify(cfg()));
    expect(r.ok).toBe(true);
    expect(r.config?.virtualPorts).toEqual([]);
  });
});
