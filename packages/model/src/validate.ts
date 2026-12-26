import { z } from 'zod';
import { DEVICE_TYPES, deviceType } from './catalog';
import type { Data, Kind } from './entities';
import { resolvePort, splitPort } from './graph';
import { SERVICE_KINDS, withChildren } from './services';
import { FILE_LIMIT } from './files';
import { MAIN, parseNetwork } from './sites';
import { COMPANY, type Doc } from './types';

const id = z.string().min(1).max(120);
const name = z.string().max(200);
const text = z.string().max(5000);
const num = z.number().min(-1e6).max(1e6);
const date = z.string().regex(/^\d{4,6}-\d{2}-\d{2}$/);
const steps = z.array(z.object({ text: z.string().max(500), done: z.boolean() })).max(200);
const typeIds = new Set(DEVICE_TYPES.map((t) => t.id));

const status = z.enum(['up', 'down', 'planned']);

const schemas = {
  settings: z.object({ company: name, floor: name, trunkY: num }),
  room: z.object({ id, siteId: id.optional(), name, x: num, y: num, w: num, h: num, floor: z.enum(['oak', 'carpet', 'tile', 'concrete']) }),
  opening: z.object({
    id, siteId: id.optional(), kind: z.enum(['door', 'window']), x: num, y: num, len: num,
    dir: z.enum(['h', 'v']), flip: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  }),
  person: z.object({ id, name, role: name, email: name.optional(), phone: name.optional() }),
  item: z.object({
    id, siteId: id.optional(),
    kind: z.enum(['desk', 'outlet', 'ap', 'printer', 'rack', 'table', 'sofa', 'plant', 'cabinet', 'kitchen', 'tv', 'gateway']),
    name, x: num, y: num, w: num, h: num,
    rot: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
    personId: id.optional(),
    rack: z.object({ units: z.number().int().min(1).max(100), purpose: z.enum(['network', 'server']) }).optional(),
  }),
  device: z.object({
    id, typeId: z.string().refine((t) => typeIds.has(t), 'unbekannter Gerätetyp'), name, itemId: id,
    unit: z.number().int().min(1).max(100).optional(),
    ip: name.optional(), mac: name.optional(), serial: name.optional(), firmware: name.optional(), note: text.optional(), bought: date.optional(),
  }),
  cable: z.object({
    id, a: id, b: id, color: z.string().max(40), type: z.enum(['Cat6a', 'Cat7', 'LWL', 'DAC']),
    length: num.optional(), label: name.optional(),
  }),
  service: z.object({
    id, kind: z.enum(SERVICE_KINDS), name, deviceId: id, parentId: id.optional(),
    product: z.string().regex(/^[a-z0-9][a-z0-9.-]{0,79}$/, 'ungültige Produktkennung').optional(), version: name.optional(),
    ip: name.optional(), port: z.number().int().min(1).max(65535).optional(),
    // Nur Webadressen, damit ein Klick darauf nichts ausführen kann
    url: z.string().max(500).regex(/^https?:\/\//i, 'Die Adresse muss mit http:// oder https:// beginnen').optional(),
    ownerId: id.optional(), backup: name.optional(), dependsOn: z.array(id).max(100).optional(), note: text.optional(),
  }),
  task: z.object({
    id, title: name, targetId: id, due: date, everyMonths: z.number().int().min(0).max(1200), template: name.optional(), steps,
  }),
  history: z.object({
    id, date, text, by: name, targetId: id, target: name.optional(),
    check: z.object({ title: name, result: z.enum(['ok', 'issues']), due: date, steps, template: name.optional() }).optional(),
  }),
  site: z.object({
    id, name, address: name.optional(), lat: z.number().min(-85).max(85).optional(), lon: z.number().min(-180).max(180).optional(), turn: z.number().min(-360).max(360).optional(),
    x: num.optional(), y: num.optional(), networks: z.array(z.string().max(60).refine(parseNetwork, 'Netze so angeben: 192.168.1.0/24')).max(100),
    floor: name.optional(), trunkY: num.optional(), note: text.optional(),
  }),
  tunnel: z.object({ id, name: name.optional(), a: id, b: id, type: z.enum(['ipsec', 'wireguard', 'openvpn', 'sdwan', 'line', 'other']), status, note: text.optional() }),
  uplink: z.object({ id, siteId: id, name, deviceId: id.optional(), ip: name.optional(), speed: name.optional(), status, note: text.optional() }),
  file: z.object({
    id, targetId: id, name: name.min(1), type: z.enum(['jpeg', 'png', 'pdf', 'other']), size: z.number().int().min(0).max(FILE_LIMIT), date, by: name, note: text.optional(),
  }),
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

  const sites = new Set([MAIN, ...doc.sites.map((s) => s.id)]);
  for (const x of [...doc.rooms, ...doc.items]) if (x.siteId && !sites.has(x.siteId)) out.push(`${x.name}: Den Standort gibt es nicht.`);
  if (doc.openings.some((o) => o.siteId && !sites.has(o.siteId))) out.push('Eine Tür oder ein Fenster gehört zu einem Standort, den es nicht gibt.');
  for (const t of doc.tunnels) if ([t.a, t.b].some((e) => !devices.has(e) && !sites.has(e))) out.push('Ein Tunnel endet an einem Gerät oder Standort, den es nicht gibt.');
  for (const u of doc.uplinks) if (!sites.has(u.siteId) || (u.deviceId && !devices.has(u.deviceId))) out.push(`${u.name}: Den Standort oder das Gerät der Internetleitung gibt es nicht.`);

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

  const services = new Map(doc.services.map((s) => [s.id, s]));
  for (const s of doc.services) {
    if (!devices.has(s.deviceId)) out.push(`${s.name}: Das Gerät, auf dem der Dienst läuft, fehlt.`);
    if (s.ownerId && !people.has(s.ownerId)) out.push(`${s.name}: Die verantwortliche Person gibt es nicht.`);
    if (s.dependsOn?.some((id) => id === s.id || !services.has(id))) out.push(`${s.name}: Einen Dienst, den er braucht, gibt es nicht.`);
    if (!s.parentId) continue;
    if (services.get(s.parentId)?.deviceId !== s.deviceId) out.push(`${s.name}: Der übergeordnete Dienst läuft nicht auf demselben Gerät.`);
    else if (withChildren(doc, s.id).has(s.parentId)) out.push(`${s.name}: Der Dienst kann nicht in sich selbst laufen.`);
  }

  for (const t of doc.tasks)
    if (!items.has(t.targetId) && !devices.has(t.targetId) && !services.has(t.targetId) && t.targetId !== COMPANY) out.push(`${t.title}: Das Ziel der Wartung gibt es nicht.`);
  for (const f of doc.files)
    if (!items.has(f.targetId) && !devices.has(f.targetId) && !services.has(f.targetId) && !sites.has(f.targetId) && f.targetId !== COMPANY) out.push(`${f.name}: Das Objekt zu dieser Datei gibt es nicht.`);
  for (const port of Object.keys(doc.vlans))
    if (!devices.has(splitPort(port)[0])) out.push('Ein VLAN gehört zu einem Gerät, das es nicht gibt.');
  return out;
}
