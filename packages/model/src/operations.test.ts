import { describe, expect, it } from 'vitest';
import { demoDoc, emptyDoc } from './demo';
import { applyChanges, confirm, diff, outdated } from './diff';
import { stable, toEntities } from './entities';
import { freePorts, trace } from './graph';
import { findPort, logMaintenance, runAll, type Operation } from './operations';
import { lostServices, serviceTree, support } from './services';
import { docProblems, parseEntity } from './validate';

const demo = () => demoDoc(new Date('2026-12-25T12:00:00Z'));
const revs = (doc = demo()) => Object.fromEntries(toEntities(doc).map((e) => [`${e.kind}/${e.id}`, 1]));

const office: Operation[] = [
  { op: 'add_room', name: 'Büro', x: 0, y: 0, w: 600, h: 400 },
  { op: 'add_room', name: 'Technik', x: 600, y: 0, w: 300, h: 400 },
  { op: 'add_opening', kind: 'door', x: 600, y: 200 },
  { op: 'add_item', kind: 'rack', name: 'Schrank', room: 'Technik', units: 12 },
  { op: 'add_device', type: 'tl-sg3428', at: 'schrank' },
  { op: 'add_device', type: 'patch-24', at: 'Schrank', name: 'PF-A', unit: 10 },
  { op: 'add_item', kind: 'desk', name: 'Tisch 1', room: 'Büro' },
  { op: 'add_item', kind: 'desk', name: 'Tisch 2', room: 'Büro' },
  { op: 'add_item', kind: 'outlet', name: 'Dose 01', room: 'Büro' },
  { op: 'add_person', name: 'Eva Klein', desk: 'Tisch 1' },
  { op: 'add_device', type: 'pc', at: 'Eva Klein' },
  { op: 'connect', from: { device: 'PC-01' }, to: { device: 'Dose 01', port: '1' } },
  { op: 'connect', from: { device: 'Dose 01', port: 'r1' }, to: { device: 'PF-A', port: 'r5' } },
  { op: 'connect', from: { device: 'PF-A', port: '5' }, to: { device: 'SW-01', port: '5' }, length: 0.5 },
];

describe('Bauanweisungen', () => {
  it('bauen ein Büro bis zum Switch', () => {
    const { doc, done } = runAll(emptyDoc(), office);
    expect(done).toHaveLength(office.length);
    expect(docProblems(doc)).toEqual([]);
    for (const e of toEntities(doc)) parseEntity(e.kind, e.id, e.data);
    expect(trace(doc, findPort(doc, { device: 'PC-01' })).ports.at(-1)).toBe(findPort(doc, { device: 'SW-01', port: '5' }));
    const [a, b] = doc.items.filter((i) => i.kind === 'desk');
    expect(Math.abs(a!.x - b!.x) >= 160 || Math.abs(a!.y - b!.y) >= 80).toBe(true);
  });
  it('gelten ganz oder gar nicht und nennen die Stelle', () => {
    const doc = demo();
    const before = stable(doc);
    expect(() => runAll(doc, [{ op: 'add_person', name: 'X' }, { op: 'update_device', device: 'SW-1', name: 'Y' }])).toThrow(/Anweisung 2 .*gibt es nicht/);
    expect(stable(doc)).toBe(before);
  });
  it.each<[string, Operation, RegExp]>([
    ['belegte Höheneinheit', { op: 'add_device', type: 'tl-sg3428', at: 'Netzwerkschrank', unit: 8 }, /belegt.*Frei für 1 HE/],
    ['unbekannter Typ', { op: 'add_device', type: 'cisco', at: 'Netzwerkschrank' }, /list_device_types/],
    ['belegter Port', { op: 'connect', from: { device: 'SW-01', port: '1' }, to: { device: 'RT-01', port: '2' } }, /steckt schon/],
    ['fremder Platz', { op: 'seat', person: 'Anna Berger', desk: 'Jonas Huber' }, /sitzt schon/],
    ['Switch am Tisch', { op: 'add_device', type: 'tl-sg3428', at: 'Anna Berger' }, /gehört in einen Schrank/],
  ])('lehnen ab: %s', (_, op, message) => expect(() => runAll(demo(), [op])).toThrow(message));
});

describe('Wartung eintragen', () => {
  it('verlangt alle Schritte', () => {
    const doc = demo();
    const task = doc.tasks.find((t) => t.title.includes('USV'))!;
    expect(() => logMaintenance(doc, { task: task.title, note: 'ok' }, 'Eva')).toThrow(/Noch offen/);
    logMaintenance(doc, { task: task.title, note: 'ok', stepsDone: task.steps.map((s) => s.text) }, 'Eva');
    expect(doc.history[task.targetId]![0]).toMatchObject({ by: 'Eva', text: `${task.title}: ok` });
  });
});

describe('Unterschiede', () => {
  it('führen von einem Plan zum anderen', () => {
    const before = demo();
    const { doc } = runAll(before, [{ op: 'remove', kind: 'device', target: 'SW-02' }, { op: 'add_person', name: 'Neu' }]);
    const { changes } = diff(confirm(before, revs()), doc);
    expect(stable(applyChanges(before, changes))).toBe(stable(doc));
  });
  it('erkennen einen veralteten Vorschlag', () => {
    const before = demo();
    const { changes } = diff(confirm(before, revs()), runAll(before, [{ op: 'update_device', device: 'SW-01', ip: '10.0.0.9' }]).doc);
    expect(outdated(confirm(before, revs()), changes)).toEqual([]);
    const sw = before.devices.find((d) => d.name === 'SW-01')!;
    sw.note = 'anders';
    expect(outdated(confirm(before, { ...revs(), [`device/${sw.id}`]: 2 }), changes)).toHaveLength(1);
  });
});

it('nennt beim Entfernen, was mitgeht', () => {
  const [text] = runAll(demoDoc(), [{ op: 'remove', kind: 'item', target: 'Anna Berger' }]).done;
  expect(text).toMatch(/entfernt, samt PC-01.*\d Kabel/);
});

describe('Dienste', () => {
  const build: Operation[] = [
    { op: 'add_service', kind: 'vm', name: 'VM Test', device: 'SRV-01', product: 'debian', version: '12', owner: 'Anna Berger' },
    { op: 'add_service', kind: 'container', name: 'Wiki', device: 'SRV-01', inside: 'VM Test', depends_on: ['PostgreSQL'] },
  ];
  it('laufen in einer VM und verschwinden mit ihr', () => {
    const { doc } = runAll(demoDoc(), build);
    expect(docProblems(doc)).toEqual([]);
    expect(serviceTree(doc, doc.services.find((s) => s.name === 'Wiki')!.deviceId).find((x) => x.service.name === 'Wiki')?.depth).toBe(1);
    const gone = runAll(doc, [{ op: 'remove', kind: 'service', target: 'VM Test' }]);
    expect(gone.done[0]).toContain('samt Wiki');
    expect(gone.doc.services.some((s) => s.name === 'Wiki')).toBe(false);
  });
  it('laufen nur in einer VM desselben Geräts', () => {
    expect(() => runAll(demoDoc(), [{ op: 'add_service', kind: 'service', name: 'X', device: 'SRV-02', inside: 'VM Datenbank' }])).toThrow('läuft nicht auf');
  });
  it('fallen mit, wenn ein anderer Dienst fehlt', () => {
    const doc = demoDoc();
    const lost = lostServices(doc, new Set([doc.devices.find((d) => d.name === 'SRV-01')!.id]));
    expect(doc.services.filter((s) => lost.has(s.id)).map((s) => s.name)).toEqual(expect.arrayContaining(['PostgreSQL', 'Warenwirtschaft', 'Nextcloud']));
    expect(doc.services.filter((s) => lost.has(s.id)).map((s) => s.name)).not.toContain('Dateifreigaben');
  });
  it('verlieren Verweise, wenn etwas gelöscht wird', () => {
    const { doc } = runAll(demoDoc(), [{ op: 'remove', kind: 'device', target: 'SRV-01' }, { op: 'remove', kind: 'person', target: 'Anna Berger' }]);
    expect(docProblems(doc)).toEqual([]);
  });
  it('nehmen keine Adressen an, die Code ausführen', () => {
    expect(() => parseEntity('service', 's', { id: 's', kind: 'service', name: 'x', deviceId: 'd', url: 'javascript:alert(1)' })).toThrow();
  });
  it('kennen das Ende der Sicherheitsupdates', () => {
    const cycles = [{ cycle: '1', eol: true }, { cycle: '12', eol: '2028-06-30' }, { cycle: '13', eol: '2026-02-01' }, { cycle: '9', eol: false }];
    expect(support('12.5', cycles, '2025-12-25')).toMatchObject({ state: 'ok', until: '2028-06-30' });
    expect(support('v13', cycles, '2025-12-25')?.state).toBe('soon');
    expect(support('1.4', cycles, '2025-12-25')?.state).toBe('ended');
    expect(support('9', cycles, '2025-12-25')?.state).toBe('ok');
    expect(support('120', cycles, '2025-12-25')).toBeUndefined();
  });
});

it('nimmt an der Dose zuerst den Anschluss, der zum Schrank führt', () => {
  const doc = demoDoc();
  const box = doc.devices.find((d) => d.name === 'Dose 02')!;
  expect(freePorts(doc, box.itemId).map((p) => p.def.key)).toEqual(['2']);
  doc.cables = doc.cables.filter((c) => ![c.a, c.b].some((p) => p === `${box.id}:1` || p === `${box.id}:r1`));
  expect(freePorts(doc, box.itemId).map((p) => p.def.key)).toEqual(['2', '1']);
  expect(freePorts(doc, box.itemId, 'rear').map((p) => p.def.key)).toEqual(['r1']);
});
