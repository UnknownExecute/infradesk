import { describe, expect, it } from 'vitest';
import { conditions, demoDoc, markStopped, tunnelName, type Found, type Observed } from './index';

const none: Observed = { connections: [], agents: [], deadServices: [], cycles: {} };
const found = (x: Partial<Found>): Found => ({ machines: [], tunnels: [], notes: [], ...x });
const seen = (f: Found, extra = {}): Observed => ({ ...none, connections: [{ id: 'c1', kind: 'opnsense', host: '10.0.1.1', found: f, failures: 0, error: null, ...extra }] });
const doc = { ...demoDoc(), tasks: [] };

describe('Warnungen', () => {
  it('Wartung: überfällig, bald, später', () => {
    const [t] = demoDoc().tasks;
    const at = (due: string) => conditions({ ...doc, tasks: [{ ...t!, due }] }, none, '2026-12-26').map((c) => [c.level, c.title.split(':')[0]]);
    expect([at('2026-12-25'), at('2026-12-26'), at('2027-01-02'), at('2027-01-03')]).toEqual([[['warn', 'Wartung überfällig']], [['info', 'Wartung steht an']], [['info', 'Wartung steht an']], []]);
  });

  it('Tunnel: eine Störung, auch wenn beide Firewalls sie melden, und keine bei geplanten', () => {
    const t = doc.tunnels.find((x) => doc.devices.some((d) => d.id === x.a) && doc.devices.some((d) => d.id === x.b))!;
    const side = (id: string) => {
      const d = doc.devices.find((x) => x.id === id)!;
      return found({ machines: [{ key: 'fw', category: 'firewall', name: d.name, ip: d.ip, online: true, services: [] }], tunnels: [{ machine: 'fw', name: tunnelName(doc, t), type: t.type, up: false }] });
    };
    const both: Observed = { ...none, connections: [t.a, t.b].map((id, i) => ({ ...seen(side(id)).connections[0]!, id: `c${i}` })) };
    expect(conditions(doc, both, '2026-12-26')).toMatchObject([{ key: `tunnel:${t.id}`, level: 'bad', target: { type: 'tunnel', id: t.id } }]);
    const planned = { ...doc, tunnels: doc.tunnels.map((x) => ({ ...x, status: 'planned' as const })) };
    expect(conditions(planned, both, '2026-12-26')).toEqual([]);
    // Ohne Verkehr ist nicht gestört
    expect(conditions(doc, seen(found({ tunnels: [{ machine: 'fw', name: 'x', type: 'wireguard' }] })), '2026-12-26')).toEqual([]);
  });

  it('meldet nur VMs, die vorher liefen, und nicht einzeln, wenn der ganze Server weg ist', () => {
    const vm = (name: string, running: boolean) => ({ kind: 'vm' as const, name, running });
    const server = (online: boolean, ...services: Found['machines'][0]['services']) => found({ machines: [{ key: 'p', category: 'server', name: 'pve', online, services }] });
    const first = server(true, vm('web', true), vm('alt', false));
    markStopped(first, null);
    const second = server(true, vm('web', false), vm('alt', false));
    markStopped(second, first);
    expect(conditions(doc, seen(second), '2026-12-26').map((c) => c.title)).toEqual(['web läuft nicht mehr']);
    // Bleibt bestehen, bis sie wieder läuft
    const third = server(true, vm('web', false));
    markStopped(third, second);
    expect(conditions(doc, seen(third), '2026-12-26')).toHaveLength(1);
    expect(conditions(doc, seen(server(false, { ...vm('web', false), stopped: true })), '2026-12-26').map((c) => c.title)).toEqual(['pve ist nicht verbunden']);
  });

  it('Abruf: erst beim zweiten Fehlschlag', () => {
    expect(conditions(doc, seen(found({}), { failures: 1, error: 'x' }), '2026-12-26')).toEqual([]);
    expect(conditions(doc, seen(found({}), { failures: 2, error: 'x' }), '2026-12-26')).toMatchObject([{ level: 'warn', text: 'x' }]);
  });

  it('Sicherheitsupdates: vorbei und bald vorbei', () => {
    const s = { ...doc.services[0]!, product: 'debian', version: '12' };
    const at = (eol: string) => conditions({ ...doc, services: [s] }, { ...none, cycles: { debian: [{ cycle: '12', eol }] } }, '2026-12-26').map((c) => c.title);
    expect(at('2026-06-01')[0]).toContain('keine Sicherheitsupdates mehr');
    expect(at('2027-01-20')[0]).toContain('enden bald');
    expect(at('2027-03-20')).toEqual([]);
  });
});
