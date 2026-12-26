import { describe, expect, it } from 'vitest';
import { connectProblem, remove } from './commands';
import { demoDoc, emptyDoc } from './demo';
import { fromEntities, stable, toEntities } from './entities';
import { outage, roomOf } from './graph';
import { runAll } from './operations';
import { networkConflicts, parseNetwork, siteImpact, siteList, sitePlan, tunnelEnd, tunnelProblem } from './sites';
import type { Doc } from './types';
import { docProblems } from './validate';

const id = (doc: Doc, name: string) => doc.devices.find((d) => d.name === name)!.id;

describe('Standorte', () => {
  it('haben getrennte Raumpläne', () => {
    const doc = demoDoc();
    const [main, graz] = [sitePlan(doc, 'main'), sitePlan(doc, 'site-graz')];
    expect(main.rooms).toHaveLength(9);
    expect(graz.rooms.map((r) => r.name)).toEqual(['Büro', 'Technik']);
    expect(roomOf(doc, graz.items.find((i) => i.name === 'Platz GRZ 1')!)?.name).toBe('Büro');
    expect(roomOf(doc, main.items.find((i) => i.name === 'Platz 1')!)?.name).toBe('Buchhaltung');
  });
  it('brauchen für alte Pläne nichts Neues', () => {
    const doc = emptyDoc();
    expect(siteList(doc)).toHaveLength(1);
    expect(toEntities(doc)).toHaveLength(1);
  });
  it('lassen sich samt Geräten und Tunneln löschen', () => {
    const doc = demoDoc();
    remove(doc, 'site', 'site-graz');
    expect(docProblems(doc)).toEqual([]);
    expect(doc.tunnels.map((t) => t.id)).toEqual(['tu-2']);
    expect(doc.devices.some((d) => d.name === 'FW-GRZ')).toBe(false);
  });
  it('Kabel gehen nicht von Ort zu Ort', () =>
    expect(connectProblem(demoDoc(), `${id(demoDoc(), 'FW-GRZ')}:2`, `${id(demoDoc(), 'FW-SBG')}:2`)).toContain('verschiedenen Standorten'));
});

describe('Tunnel', () => {
  it('bleiben am Standort, wenn das Gerät getauscht wird', () => {
    const doc = demoDoc();
    remove(doc, 'device', id(doc, 'FW-GRZ'));
    expect(tunnelEnd(doc, doc.tunnels[0]!.b)).toEqual({ siteId: 'site-graz' });
    expect(docProblems(doc)).toEqual([]);
  });
  it('verbinden nur Router und Firewalls verschiedener Standorte', () => {
    const doc = demoDoc();
    expect(tunnelProblem(doc, id(doc, 'RT-01'), 'main')).toContain('verschiedene');
    expect(tunnelProblem(doc, id(doc, 'SW-01'), id(doc, 'FW-GRZ'))).toContain('enden an');
    expect(tunnelProblem(doc, id(doc, 'FW-GRZ'), id(doc, 'RT-01'))).toContain('schon');
  });
});

describe('Ausfall zwischen Standorten', () => {
  it('schneidet Standorte ab, wenn die zentrale Firewall ausfällt', () => {
    const doc = demoDoc();
    const hit = siteImpact(doc, id(doc, 'RT-01'));
    expect([...hit.cut]).toEqual(['site-graz', 'site-sbg']);
    expect([...hit.internet]).toEqual(['main']);
  });
  it('nutzt Umwege und Reserveleitungen', () => {
    const doc = demoDoc();
    expect(siteImpact(doc, 'up-1').cut.size).toBe(0);
    expect([...siteImpact(doc, 'tu-1').cut]).toEqual(['site-graz']);
    doc.tunnels[2]!.status = 'up';
    expect(siteImpact(doc, 'tu-1').cut.size).toBe(0);
    expect([...siteImpact(doc, 'up-3').cut]).toEqual(['site-graz']);
  });
  it('lässt Geräte anderer Standorte in Ruhe', () => {
    const doc = demoDoc();
    const lost = outage(doc, id(doc, 'FW-GRZ'));
    expect(lost.has(id(doc, 'NB-GRZ-1'))).toBe(true);
    expect(lost.has(id(doc, 'PC-01'))).toBe(false);
  });
});

describe('IP-Bereiche', () => {
  it('werden gelesen', () => {
    expect(parseNetwork('10.0.0.5/24')).toEqual([167772160, 167772415]);
    for (const bad of ['10.0.0.0', '10.0.0.0/33', 'x/24', '10.0.0/24']) expect(parseNetwork(bad)).toBeUndefined();
  });
  it('dürfen sich zwischen verbundenen Standorten nicht überschneiden', () => {
    const doc = demoDoc();
    expect(networkConflicts(doc)).toEqual([]);
    doc.sites[2]!.networks = ['10.1.5.0/24'];
    // Graz und Salzburg hängen auch über Linz zusammen
    doc.tunnels.pop();
    expect(networkConflicts(doc).map((c) => c.networks)).toEqual([['10.1.0.0/16', '10.1.5.0/24']]);
    doc.tunnels = [];
    expect(networkConflicts(doc)).toEqual([]);
  });
});

it('die KI baut einen Standort mit Firewall, Leitung und Tunnel', () => {
  const { doc, done } = runAll(demoDoc(), [
    { op: 'add_site', name: 'Wien', address: 'Wien', networks: ['10.3.0.0/16'] },
    { op: 'add_room', name: 'Büro Wien', x: 0, y: 0, w: 400, h: 300, site: 'Wien' },
    { op: 'add_item', kind: 'gateway', name: 'FW-WIE', room: 'Büro Wien' },
    { op: 'add_uplink', site: 'Wien', name: 'Glasfaser Wien', device: 'FW-WIE' },
    { op: 'add_tunnel', from: 'RT-01', to: 'FW-WIE', type: 'wireguard' },
    { op: 'update_tunnel', tunnel: 'Zentrale Linz – Wien', status: 'down' },
  ]);
  expect(docProblems(doc)).toEqual([]);
  expect(done.at(-2)).toBe('Tunnel Zentrale Linz – Wien angelegt');
  expect(sitePlan(doc, doc.sites.at(-1)!.id).items).toHaveLength(1);
  expect(stable(fromEntities(toEntities(doc)))).toBe(stable(doc));
  expect(() => runAll(doc, [{ op: 'update_site', site: 'Wien', networks: ['falsch'] }])).toThrow('kein Netz');
  expect(() => runAll(doc, [{ op: 'remove', kind: 'site', target: 'Zentrale Linz' }])).toThrow('nicht löschen');
});
