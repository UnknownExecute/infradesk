import { describe, expect, it } from 'vitest';
import { demoDoc } from './demo';
import { deviceType } from './catalog';
import { cableAt, farEnd, freeAt, outage, portId, resolvePort, trace } from './graph';

const doc = demoDoc(new Date('2026-12-25T12:00:00Z'));
const device = (name: string) => doc.devices.find((d) => d.name === name)!;

describe('Demo-Daten', () => {
  it('verwenden nur vorhandene Ports und jeden höchstens einmal', () => {
    const used = doc.cables.flatMap((c) => [c.a, c.b]);
    expect(used.filter((p) => !resolvePort(doc, p))).toEqual([]);
    expect(new Set(used).size).toBe(used.length);
  });
  it('haben keine Überschneidungen im Schrank', () => {
    for (const d of doc.devices.filter((x) => x.unit !== undefined))
      expect(freeAt(doc, d.itemId, d.unit!, deviceType(d.typeId).units, d.id), d.name).toBe(true);
  });
});

describe('Kabelverfolgung', () => {
  it('führt vom PC über Dose und Patchfeld zum Switch', () => {
    const pc = device('PC-01');
    const t = trace(doc, portId(pc.id, 'lan'));
    const cats = t.ports.map((p) => deviceType(resolvePort(doc, p)!.device.typeId).category);
    expect(cats).toEqual(['pc', 'outlet', 'outlet', 'patch', 'patch', 'switch']);
    expect(t.cables).toHaveLength(3);
  });
  it('liefert denselben Weg, egal wo man beginnt', () => {
    const t = trace(doc, portId(device('PC-01').id, 'lan'));
    for (const p of t.ports) {
      const other = trace(doc, p);
      expect(new Set(other.ports)).toEqual(new Set(t.ports));
      expect([t.ports[0], t.ports.at(-1)]).toContain(other.ports[0]);
    }
  });
  it('findet das Endgerät am Switchport', () => {
    const end = farEnd(doc, portId(device('PC-01').id, 'lan'))!;
    expect(farEnd(doc, end.id)!.device.name).toBe('PC-01');
  });
  it('endet bei einem freien Port ohne Kabel', () => {
    const pc = device('PC-01');
    const without = { ...doc, cables: doc.cables.filter((c) => c !== cableAt(doc, portId(pc.id, 'lan'))) };
    expect(trace(without, portId(pc.id, 'lan')).cables).toEqual([]);
    expect(farEnd(without, portId(pc.id, 'lan'))).toBeUndefined();
  });
});

describe('Ausfall', () => {
  it('trennt nur, was am ausgefallenen Switch hängt', () => {
    const lost = outage(doc, device('SW-02').id);
    expect(lost.size).toBeGreaterThan(0);
    expect(lost.has(device('PC-01').id)).toBe(false);
  });
  it('trennt beim Router-Ausfall alles', () => {
    expect(outage(doc, device('RT-01').id).has(device('PC-01').id)).toBe(true);
  });
  it('trennt bei einem Endgerät niemanden', () => {
    expect(outage(doc, device('PC-01').id).size).toBe(0);
  });
});
