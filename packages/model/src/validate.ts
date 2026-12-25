import { z } from 'zod';
import { DEVICE_TYPES, deviceType } from './catalog';
import type { Data, Kind } from './entities';
import { resolvePort, splitPort } from './graph';
import type { Doc } from './types';

const id = z.string().min(1).max(120);
const name = z.string().max(200);
const text = z.string().max(5000);
const num = z.number().min(-1e6).max(1e6);
const date = z.string().regex(/^\d{4,6}-\d{2}-\d{2}$/);
const typeIds = new Set(DEVICE_TYPES.map((t) => t.id));

const schemas = {
  settings: z.object({ company: name, floor: name, trunkY: num }),
  room: z.object({ id, name, x: num, y: num, w: num, h: num, floor: z.enum(['oak', 'carpet', 'tile', 'concrete']) }),
  opening: z.object({
    id, kind: z.enum(['door', 'window']), x: num, y: num, len: num,
    dir: z.enum(['h', 'v']), flip: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  }),
  person: z.object({ id, name, role: name, email: name.optional(), phone: name.optional() }),
  item: z.object({
    id,
    kind: z.enum(['desk', 'outlet', 'ap', 'printer', 'rack', 'table', 'sofa', 'plant', 'cabinet', 'kitchen', 'tv']),
    name, x: num, y: num, w: num, h: num,
    rot: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
    personId: id.optional(),
    rack: z.object({ units: z.number().int().min(1).max(100), purpose: z.enum(['network', 'server']) }).optional(),
  }),
  device: z.object({
    id, typeId: z.string().refine((t) => typeIds.has(t), 'unbekannter Gerätetyp'), name, itemId: id,
    unit: z.number().int().min(1).max(100).optional(),
    ip: name.optional(), serial: name.optional(), note: text.optional(), bought: date.optional(),
  }),
  cable: z.object({
    id, a: id, b: id, color: z.string().max(40), type: z.enum(['Cat6a', 'Cat7', 'LWL', 'DAC']),
    length: num.optional(), label: name.optional(),
  }),
  task: z.object({
    id, title: name, targetId: id, due: date, everyMonths: z.number().int().min(0).max(1200),
    steps: z.array(z.object({ text: z.string().max(500), done: z.boolean() })).max(200),
  }),
  history: z.object({ id, date, text, by: name, targetId: id }),
  vlan: z.object({ vlan: z.number().int().min(0).max(4094) }),
} satisfies Record<Kind, z.ZodType<Data>>;

/** Prüft ein einzelnes Objekt und entfernt unbekannte Felder. */
export function parseEntity(kind: Kind, entityId: string, data: unknown): Data {
  const parsed: Data = schemas[kind].parse(data);
  if ('id' in parsed && parsed.id !== entityId) throw new Error('Kennung und Inhalt passen nicht zusammen.');
  return parsed;
}

/** Prüft, ob alles im Plan zusammenpasst. Liefert die gefundenen Fehler. */
export function docProblems(doc: Doc): string[] {
  const out: string[] = [];
  const items = new Map(doc.items.map((i) => [i.id, i]));
  const devices = new Map(doc.devices.map((d) => [d.id, d]));
  const people = new Set(doc.people.map((p) => p.id));

  const seated = new Set<string>();
  for (const i of doc.items) {
    if (!i.personId) continue;
    if (!people.has(i.personId)) out.push(`${i.name}: Die zugeordnete Person gibt es nicht.`);
    if (seated.has(i.personId)) out.push(`${i.name}: Die Person sitzt schon an einem anderen Platz.`);
    seated.add(i.personId);
  }

  const taken = new Map<string, string>();
  for (const d of doc.devices) {
    const item = items.get(d.itemId);
    if (!item) {
      out.push(`${d.name}: Der Standort fehlt.`);
      continue;
    }
    if (d.unit === undefined) continue;
    const size = deviceType(d.typeId).units;
    if (!item.rack || d.unit + size - 1 > item.rack.units) out.push(`${d.name}: Der Platz liegt außerhalb des Schranks.`);
    for (let u = d.unit; u < d.unit + size; u++) {
      const slot = `${d.itemId}:${u}`;
      if (taken.has(slot)) out.push(`${d.name}: HE ${u} ist schon von ${taken.get(slot)} belegt.`);
      taken.set(slot, d.name);
    }
  }

  const used = new Set<string>();
  for (const c of doc.cables) {
    const a = resolvePort(doc, c.a);
    const b = resolvePort(doc, c.b);
    if (!a || !b) {
      out.push('Ein Kabel führt zu einem Port, den es nicht gibt.');
      continue;
    }
    if (a.device.id === b.device.id) out.push(`${a.device.name}: Ein Kabel verbindet das Gerät mit sich selbst.`);
    if ((a.def.kind === 'sfp') !== (b.def.kind === 'sfp')) out.push(`${a.device.name}: SFP und RJ45 passen nicht zusammen.`);
    for (const p of [a, b]) {
      if (used.has(p.id)) out.push(`${p.device.name}, Port ${p.def.label}: Hier steckt schon ein Kabel.`);
      used.add(p.id);
    }
  }

  for (const t of doc.tasks)
    if (!items.has(t.targetId) && !devices.has(t.targetId)) out.push(`${t.title}: Das Ziel der Wartung gibt es nicht.`);
  for (const port of Object.keys(doc.vlans))
    if (!devices.has(splitPort(port)[0])) out.push('Ein VLAN gehört zu einem Gerät, das es nicht gibt.');
  return out;
}
