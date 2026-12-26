import { describe, expect, it } from 'vitest';
import { COMPANY, demoDoc, docProblems, fileSize, fileTarget, fromEntities, remove, toEntities, type FileEntry } from './index';

const file = (id: string, targetId: string): FileEntry => ({ id, targetId, name: `${id}.jpg`, type: 'jpeg', size: 10, date: '2026-01-02', by: 'T' });

describe('Fotos und Dokumente', () => {
  it('gehören zum Plan und verschwinden mit ihrem Objekt', () => {
    const doc = demoDoc();
    const rack = doc.items.find((i) => i.rack)!;
    const device = doc.devices.find((d) => d.itemId === rack.id)!;
    doc.files.push(file('a', rack.id), file('b', device.id), file('c', COMPANY), file('d', 'main'));
    expect(docProblems(doc)).toEqual([]);
    expect(fromEntities(toEntities(doc)).files).toEqual(doc.files);
    expect(doc.files.map((f) => fileTarget(doc, f.targetId))).toEqual([rack.name, device.name, 'Ganze Firma', 'Zentrale Linz']);
    remove(doc, 'item', rack.id);
    expect(doc.files.map((f) => f.id)).toEqual(['c', 'd']);
    remove(doc, 'file', 'c');
    expect(doc.files.map((f) => f.id)).toEqual(['d']);
  });
  it('brauchen ein Objekt', () => {
    const doc = demoDoc();
    doc.files.push(file('a', 'weg'));
    expect(docProblems(doc)).toEqual(['a.jpg: Das Objekt zu dieser Datei gibt es nicht.']);
  });
  it('Größen sind lesbar', () => expect([fileSize(300), fileSize(5000), fileSize(2_500_000)]).toEqual(['1 KB', '5 KB', '2,4 MB']));
});
