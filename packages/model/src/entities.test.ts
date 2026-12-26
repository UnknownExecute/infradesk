import { describe, expect, it } from 'vitest';
import { demoDoc, emptyDoc } from './demo';
import { fromEntities, stable, toEntities } from './entities';
import { docProblems, parseEntity } from './validate';

const demo = () => demoDoc(new Date('2026-12-25T12:00:00Z'));

describe('Objekte', () => {
  it('ergeben wieder denselben Plan', () => {
    for (const doc of [demo(), emptyDoc()]) expect(stable(fromEntities(toEntities(doc)))).toBe(stable(doc));
  });
  it('haben eindeutige Kennungen je Art und bestehen die Prüfung', () => {
    const all = toEntities(demo());
    expect(new Set(all.map((e) => `${e.kind}/${e.id}`)).size).toBe(all.length);
    for (const e of all) expect(stable(parseEntity(e.kind, e.id, e.data))).toBe(stable(e.data));
  });
});

describe('Prüfung', () => {
  it('findet in den Beispieldaten keine Fehler', () => expect(docProblems(demo())).toEqual([]));
  it('meldet doppelt belegte Ports und Höheneinheiten', () => {
    const doc = demo();
    doc.cables.push({ ...doc.cables[0]!, id: 'doppelt' });
    const racked = doc.devices.filter((d) => d.unit !== undefined);
    racked[1]!.itemId = racked[0]!.itemId;
    racked[1]!.unit = racked[0]!.unit;
    const found = docProblems(doc).join('\n');
    expect(found).toContain('steckt schon ein Kabel');
    expect(found).toContain('ist schon von');
  });
  it('meldet Geräte ohne Standort', () => {
    const doc = demo();
    doc.items = [];
    expect(docProblems(doc).join()).toContain('Der Standort fehlt');
  });
  it('lehnt unbekannte Gerätetypen ab', () =>
    expect(() => parseEntity('device', 'x', { id: 'x', typeId: 'nein', name: 'X', itemId: 'i' })).toThrow());
});
