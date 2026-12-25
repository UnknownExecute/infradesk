import { z } from 'zod';
import { DEVICE_TYPES, deviceType } from './catalog';
import { completeTask, connectProblem, firstFree, newCable, nextName, remove, today, uid } from './commands';
import { cableAt, deviceLabel, freeAt, itemOf, portId, resolvePort, roomOf } from './graph';
import { placeOpening, placeOutlet, snap } from './placement';
import { PRODUCTS, SERVICE_KINDS } from './services';
import { SECURITY_TEMPLATES, planSecurity } from './security';
import {
  MAIN, TUNNEL_TYPES, editSite, isGateway, parseNetwork, siteById, siteIdOf, siteList, siteOfDevice, sitePlan, tunnelName, tunnelProblem, uplinkName,
} from './sites';
import { COMPANY, type Device, type Doc, type Item, type ItemKind, type PortDef, type Room, type Service, type Site, type Tunnel, type Uplink } from './types';

/**
 * Bauanweisungen, mit denen eine KI den Plan verändert. Sie nennt Dinge beim Namen,
 * Kennungen und freie Plätze ergänzt InfraDesk.
 */
export class OperationError extends Error {}
const fail = (text: string): never => {
  throw new OperationError(text);
};

const ref = z.string().min(1).describe('Name oder ID');
const port = z.object({
  device: ref.describe('Gerät, Dose oder Patchfeld: Name oder ID'),
  port: z.string().optional().describe('Portbezeichnung, z. B. "5", "LAN 1", "WAN". Rückseite von Patchfeld und Dose: "r5". Weglassen bei nur einem Port.'),
});
const cm = z.number().describe('Zentimeter');
const rot = z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('JJJJ-MM-TT');

const serviceFields = {
  product: z.string().optional().describe(`Kennung bei endoflife.date, z. B. ${PRODUCTS.slice(0, 12).map((p) => p.id).join(', ')}`),
  version: z.string().optional(), ip: z.string().optional(), port: z.number().int().min(1).max(65535).optional(), url: z.string().optional(),
  owner: ref.optional().describe('Verantwortliche Person'), backup: z.string().optional().describe('Wie und wohin gesichert wird'),
  depends_on: z.array(ref).optional().describe('Dienste, ohne die dieser nicht geht. Ersetzt die bisherige Liste.'),
  note: z.string().optional().describe('Keine Passwörter'),
};

const siteRef = ref.optional().describe('Standort. Weglassen für den ersten.');
const linkStatus = z.enum(['up', 'down', 'planned']).optional().describe('up: aktiv, down: gestört, planned: geplant');
const siteFields = {
  address: z.string().optional(), networks: z.array(z.string()).optional().describe('IP-Bereiche wie 192.168.1.0/24. Ersetzt die bisherige Liste.'),
  lat: z.number().min(-85).max(85).optional().describe('Nur eintragen, wenn die Lage sicher bekannt ist'), lon: z.number().min(-180).max(180).optional(), note: z.string().optional(),
};
const uplinkFields = { device: ref.optional().describe('Router oder Firewall, an der sie endet'), ip: z.string().optional().describe('Öffentliche IP-Adresse'), speed: z.string().optional(), status: linkStatus, note: z.string().optional().describe('Keine Passwörter') };

export const Operation = z.discriminatedUnion('op', [
  z.object({ op: z.literal('add_room'), name: z.string(), x: cm, y: cm, w: cm, h: cm, floor: z.enum(['oak', 'carpet', 'tile', 'concrete']).optional(), site: siteRef })
    .describe('Raum. x und y sind die linke obere Ecke, benachbarte Räume teilen sich eine Kante.'),
  z.object({ op: z.literal('add_opening'), kind: z.enum(['door', 'window']), x: cm, y: cm, width: cm.optional(), site: siteRef })
    .describe('Tür oder Fenster, rastet an der nächsten Wand ein'),
  z.object({ op: z.literal('add_person'), name: z.string(), role: z.string().optional(), email: z.string().optional(), phone: z.string().optional(), desk: ref.optional().describe('Schreibtisch, an dem die Person sitzt') }),
  z.object({
    op: z.literal('add_item'),
    kind: z.enum(['desk', 'outlet', 'ap', 'printer', 'rack', 'table', 'sofa', 'plant', 'cabinet', 'kitchen', 'tv', 'gateway']).describe('gateway: kleine Firewall, die nicht in einem Schrank steht'),
    name: z.string(),
    room: ref.optional().describe('Raum, in dem InfraDesk einen freien Platz sucht. Alternative zu x und y.'),
    x: cm.optional().describe('Mittelpunkt'), y: cm.optional().describe('Mittelpunkt'), rotation: rot.optional(),
    units: z.number().int().min(1).max(60).optional().describe('Nur rack: Höheneinheiten'),
    purpose: z.enum(['network', 'server']).optional().describe('Nur rack'),
    site: siteRef.describe('Standort, wenn x und y statt room angegeben sind'),
  }).describe('Möbel, Schrank, Netzwerkdose, Access Point oder Drucker. Dose, Access Point, Drucker und Display bekommen ihr Gerät automatisch, mit demselben Namen.'),
  z.object({
    op: z.literal('add_device'), type: z.string().describe('ID aus list_device_types'), name: z.string().optional(),
    at: ref.describe('Schrank oder Schreibtisch: Name oder ID, bei Schreibtischen auch der Name der Person'),
    unit: z.number().int().min(1).optional().describe('Unterste belegte Höheneinheit, 1 ist ganz unten. Weglassen für den obersten freien Platz.'),
    ip: z.string().optional(), mac: z.string().optional(), serial: z.string().optional(), firmware: z.string().optional(), bought: date.optional(), note: z.string().optional(),
  }),
  z.object({
    op: z.literal('connect'), from: port, to: port, color: z.string().optional().describe('Hexfarbe'),
    type: z.enum(['Cat6a', 'Cat7', 'LWL', 'DAC']).optional(), length: z.number().min(0).optional().describe('Meter'), label: z.string().optional(),
  }).describe('Kabel zwischen zwei freien Ports. Weg vom Arbeitsplatz: PC zu Dose "1", Dose "r1" zu Patchfeld "r5", Patchfeld "5" zu Switch.'),
  z.object({ op: z.literal('disconnect'), port }),
  z.object({ op: z.literal('seat'), person: ref, desk: ref.nullable().describe('null: Person hat keinen Platz') }),
  z.object({
    op: z.literal('update_device'), device: ref, name: z.string().optional(), ip: z.string().optional(), mac: z.string().optional(), serial: z.string().optional(), firmware: z.string().optional(),
    bought: date.optional(), note: z.string().optional().describe('Ersetzt die bisherige Notiz'), unit: z.number().int().min(1).optional(), at: ref.optional(),
  }),
  z.object({ op: z.literal('update_person'), person: ref, name: z.string().optional(), role: z.string().optional(), email: z.string().optional(), phone: z.string().optional() }),
  z.object({ op: z.literal('update_item'), item: ref, name: z.string().optional(), x: cm.optional(), y: cm.optional(), rotation: rot.optional(), units: z.number().int().min(1).max(60).optional() }),
  z.object({ op: z.literal('update_room'), room: ref, name: z.string().optional(), x: cm.optional(), y: cm.optional(), w: cm.optional(), h: cm.optional() }),
  z.object({ op: z.literal('set_vlan'), port, vlan: z.number().int().min(1).max(4094).nullable() }),
  z.object({
    op: z.literal('add_service'), kind: z.enum(SERVICE_KINDS).describe('system ist das Betriebssystem des Geräts selbst'), name: z.string(),
    device: ref.describe('Gerät, auf dem er läuft'), inside: ref.optional().describe('VM oder Container, in dem er läuft'), ...serviceFields,
  }).describe('Betriebssystem, VM, Container oder Dienst auf einem Gerät'),
  z.object({ op: z.literal('update_service'), service: ref, name: z.string().optional(), ...serviceFields }),
  z.object({
    op: z.literal('add_maintenance'), title: z.string(), target: ref.describe('Gerät, Schrank, Dienst oder "company" für die ganze Firma'), due: date,
    every_months: z.number().int().min(0).max(120).describe('0 für einmalig'), steps: z.array(z.string()).optional(),
  }),
  z.object({
    op: z.literal('plan_security'),
    templates: z.array(z.enum(SECURITY_TEMPLATES.map((t) => t.id) as [string, ...string[]])).optional().describe('Weglassen für alle, die noch fehlen'),
  }).describe('Plant wiederkehrende Sicherheitsaufgaben nach ISO 27001 mit fertigen Checklisten ein, siehe get_security_status'),
  z.object({ op: z.literal('add_site'), name: z.string(), ...siteFields }).describe('Weiterer Standort mit eigenem Raumplan'),
  z.object({ op: z.literal('update_site'), site: ref, name: z.string().optional(), ...siteFields }),
  z.object({
    op: z.literal('add_tunnel'), from: ref.describe('Router oder Firewall, ersatzweise der Standort'), to: ref, type: z.enum(TUNNEL_TYPES as [Tunnel['type'], ...Tunnel['type'][]]),
    name: z.string().optional(), status: linkStatus, note: z.string().optional().describe('Keine Schlüssel oder Passwörter'),
  }).describe('Tunnel oder Leitung zwischen zwei Standorten'),
  z.object({ op: z.literal('update_tunnel'), tunnel: ref, name: z.string().optional(), type: z.enum(TUNNEL_TYPES as [Tunnel['type'], ...Tunnel['type'][]]).optional(), status: linkStatus, note: z.string().optional() }),
  z.object({ op: z.literal('add_uplink'), site: siteRef, name: z.string().describe('z. B. Anbieter und Art'), ...uplinkFields }).describe('Internetleitung eines Standorts'),
  z.object({ op: z.literal('update_uplink'), uplink: ref, name: z.string().optional(), ...uplinkFields }),
  z.object({ op: z.literal('remove'), kind: z.enum(['room', 'item', 'device', 'person', 'service', 'site', 'tunnel', 'uplink']), target: ref }).describe('Entfernt das Objekt samt Kabeln, bei Möbeln und Schränken auch die Geräte darin, bei Standorten alles dort'),
]);
export type Operation = z.infer<typeof Operation>;

/* ---------- Suchen ---------- */

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function pick<T extends { id: string }>(list: T[], wanted: string, what: string, name: (x: T) => string, where: (x: T) => string): T {
  const byId = list.find((x) => x.id === wanted);
  if (byId) return byId;
  const hits = list.filter((x) => same(name(x), wanted));
  if (hits.length === 1) return hits[0]!;
  if (hits.length) return fail(`${what} „${wanted}“ gibt es mehrfach. Nimm die ID: ${hits.map((x) => `${x.id} (${where(x)})`).join(', ')}`);
  const near = list.filter((x) => name(x).toLowerCase().includes(wanted.trim().toLowerCase())).slice(0, 5);
  return fail(`${what} „${wanted}“ gibt es nicht.${near.length ? ` Ähnlich: ${near.map(name).join(', ')}` : ''}`);
}

export const WHOLE = 'Ganze Firma';

export const findRoom = (doc: Doc, r: string) => pick(doc.rooms, r, 'Raum', (x) => x.name, (x) => `${x.w} × ${x.h} cm`);
export const findPerson = (doc: Doc, r: string) => pick(doc.people, r, 'Person', (x) => x.name, (x) => x.role);
export const findDevice = (doc: Doc, r: string) =>
  pick(doc.devices, r, 'Gerät', (x) => x.name, (x) => [itemOf(doc, x)?.name, x.unit && `HE ${x.unit}`].filter(Boolean).join(', '));
export function findItem(doc: Doc, r: string): Item {
  const person = doc.people.filter((p) => same(p.name, r));
  const seat = person.length === 1 && doc.items.find((i) => i.personId === person[0]!.id);
  return seat || pick(doc.items, r, 'Möbel oder Schrank', (x) => x.name, (x) => roomOf(doc, x)?.name ?? 'ohne Raum');
}
export const findService = (doc: Doc, r: string) =>
  pick(doc.services, r, 'Dienst', (x) => x.name, (x) => `auf ${findDevice(doc, x.deviceId).name}`);
export const findSite = (doc: Doc, r: string) => pick(siteList(doc), r, 'Standort', (x) => x.name, (x) => x.address ?? '');
export const findTunnel = (doc: Doc, r: string) => pick(doc.tunnels, r, 'Tunnel', (x) => tunnelName(doc, x), (x) => x.type);
export const findUplink = (doc: Doc, r: string) => pick(doc.uplinks, r, 'Internetleitung', (x) => uplinkName(doc, x), (x) => siteById(doc, x.siteId)?.name ?? '');
/** Router oder Firewall, sonst der Standort */
const findEnd = (doc: Doc, r: string) => (doc.devices.some((d) => d.id === r || same(d.name, r)) ? findDevice(doc, r) : findSite(doc, r)).id;
/** Für neue Räume und Möbel. Beim ersten Standort bleibt das Feld leer. */
const inSite = (doc: Doc, r?: string) => {
  const id = r === undefined ? MAIN : findSite(doc, r).id;
  return id === MAIN ? {} : { siteId: id };
};
const siteData = (o: { address?: string; networks?: string[]; lat?: number; lon?: number; note?: string }): Partial<Site> => {
  const bad = o.networks?.find((n) => !parseNetwork(n));
  if (bad) return fail(`„${bad}“ ist kein Netz. Schreibe es so: 192.168.1.0/24`);
  if ((o.lat === undefined) !== (o.lon === undefined)) return fail('lat und lon gehören zusammen.');
  return { address: o.address, networks: o.networks, lat: o.lat, lon: o.lon, note: o.note };
};
function uplinkData(doc: Doc, siteId: string, o: { device?: string; ip?: string; speed?: string; status?: Uplink['status']; note?: string }): Partial<Uplink> {
  const device = o.device === undefined ? undefined : findDevice(doc, o.device);
  if (device && (!isGateway(device) || siteOfDevice(doc, device) !== siteId)) return fail(`${device.name} ist kein Router und keine Firewall an diesem Standort.`);
  return { deviceId: device?.id, ip: o.ip, speed: o.speed, status: o.status, note: o.note };
}

/** Gerät, Möbel oder Dienst, an dem eine Wartung hängen kann */
export function findTarget(doc: Doc, r: string): Device | Item | Service | { id: string; name: string } {
  if (r === COMPANY || same(r, WHOLE)) return { id: COMPANY, name: WHOLE };
  try {
    return findDevice(doc, r);
  } catch (e) {
    if (doc.items.some((i) => i.id === r || same(i.name, r))) return findItem(doc, r);
    if (doc.services.some((s) => s.id === r || same(s.name, r))) return findService(doc, r);
    throw e;
  }
}

export function findPort(doc: Doc, p: { device: string; port?: string }): string {
  const device = findDevice(doc, p.device);
  const { ports } = deviceType(device.typeId);
  const front = ports.filter((x) => x.side === 'front' || !x.through);
  const listed = (list: PortDef[]) => list.map((x) => x.key).join(', ');
  if (p.port === undefined) {
    if (front.length === 1) return portId(device.id, front[0]!.key);
    return fail(ports.length ? `${device.name} hat mehrere Ports. Gib einen an: ${listed(ports)}` : `${device.name} hat keine Netzwerkports.`);
  }
  const wanted = p.port.trim();
  const def = ports.find((x) => same(x.key, wanted)) ?? ports.find((x) => same(x.label, wanted));
  return def ? portId(device.id, def.key) : fail(`${device.name} hat keinen Port „${wanted}“. Vorhanden: ${listed(ports) || 'keiner'}`);
}

/* ---------- Platzieren ---------- */

const SIZE: Record<ItemKind, { w: number; h: number; typeId?: string }> = {
  desk: { w: 160, h: 80 }, outlet: { w: 18, h: 10, typeId: 'outlet-2' }, ap: { w: 24, h: 24, typeId: 'eap670' },
  printer: { w: 60, h: 60, typeId: 'printer' }, rack: { w: 80, h: 80 }, table: { w: 200, h: 100 }, sofa: { w: 170, h: 70 },
  plant: { w: 50, h: 50 }, cabinet: { w: 120, h: 40 }, kitchen: { w: 300, h: 60 }, tv: { w: 130, h: 12, typeId: 'tv' }, gateway: { w: 44, h: 30, typeId: 'firewall-desk' },
};
const WALL = 15;

/** Platzbedarf samt Stuhl vor dem Schreibtisch */
function footprint(i: Pick<Item, 'kind' | 'x' | 'y' | 'w' | 'h' | 'rot'>) {
  const turned = i.rot % 180 !== 0;
  const w = turned ? i.h : i.w;
  const h = turned ? i.w : i.h;
  const box = { l: i.x - w / 2, t: i.y - h / 2, r: i.x + w / 2, b: i.y + h / 2 };
  if (i.kind === 'desk') {
    if (i.rot === 0) box.b += 70;
    else if (i.rot === 90) box.l -= 70;
    else if (i.rot === 180) box.t -= 70;
    else box.r += 70;
  }
  return box;
}

function freeSpot(doc: Doc, room: Room, item: Omit<Item, 'id' | 'x' | 'y'>): { x: number; y: number } {
  const onWall = item.kind === 'outlet';
  const others = doc.items.filter((i) => siteIdOf(i) === siteIdOf(room) && (onWall ? i.kind === 'outlet' : i.kind !== 'outlet' && i.kind !== 'ap')).map(footprint);
  const gap = onWall ? 30 : 10;
  if (onWall) {
    for (const y of [room.y, room.y + room.h])
      for (let x = room.x + 60; x < room.x + room.w - 30; x += 20) {
        const at = placeOutlet([room], { x, y });
        if (!others.some((o) => at.x > o.l - gap && at.x < o.r + gap && Math.abs(at.y - (o.t + o.b) / 2) < 20)) return at;
      }
  } else
    for (let y = room.y + WALL; y < room.y + room.h; y += 10)
      for (let x = room.x + WALL; x < room.x + room.w; x += 10) {
        const zero = footprint({ ...item, x: 0, y: 0 });
        const at = { x: x - zero.l, y: y - zero.t };
        const box = footprint({ ...item, ...at });
        if (box.r > room.x + room.w - WALL || box.b > room.y + room.h - WALL) continue;
        if (!others.some((o) => box.l < o.r + gap && box.r > o.l - gap && box.t < o.b + gap && box.b > o.t - gap)) return at;
      }
  return fail(`In „${room.name}“ ist kein Platz mehr für „${item.name}“.`);
}

function rackUnit(doc: Doc, rack: Item, typeId: string, unit: number | undefined, except?: string): number {
  const size = deviceType(typeId).units;
  if (!size) return fail(`${deviceType(typeId).model} passt nicht in einen Schrank.`);
  if (unit === undefined) return firstFree(doc, rack.id, size) ?? fail(`In „${rack.name}“ ist kein Platz mehr für ${size} HE.`);
  if (freeAt(doc, rack.id, unit, size, except)) return unit;
  const free = Array.from({ length: rack.rack!.units }, (_, i) => i + 1).filter((u) => freeAt(doc, rack.id, u, size, except));
  return fail(`HE ${unit} in „${rack.name}“ ist belegt oder liegt außerhalb. Frei für ${size} HE: ${free.join(', ') || 'keine'}`);
}

const assign = <T extends object>(target: T, patch: Partial<T>) => {
  for (const [k, v] of Object.entries(patch)) if (v !== undefined) (target as Record<string, unknown>)[k] = v;
};

const counted = (n: number, one: string, many: string) => n > 0 && `${n} ${n === 1 ? one : many}`;

/* ---------- Ausführen ---------- */

/** Führt eine Anweisung auf `doc` aus und beschreibt das Ergebnis in einem Satz. */
export function run(doc: Doc, o: Operation): string {
  switch (o.op) {
    case 'add_room': {
      if (o.w < 80 || o.h < 80) return fail('Ein Raum braucht mindestens 80 × 80 cm.');
      doc.rooms.push({ id: uid('r'), ...inSite(doc, o.site), name: o.name, x: o.x, y: o.y, w: o.w, h: o.h, floor: o.floor ?? 'carpet' });
      return `Raum ${o.name} angelegt`;
    }
    case 'add_opening': {
      const len = o.width ?? (o.kind === 'door' ? 90 : 160);
      const site = inSite(doc, o.site);
      const at = placeOpening(sitePlan(doc, siteIdOf(site)).rooms, o, len);
      if (!at) return fail('Türen und Fenster brauchen eine Wand. Lege zuerst einen Raum an.');
      doc.openings.push({ id: uid('o'), ...site, kind: o.kind, len, flip: 0, ...at });
      return o.kind === 'door' ? 'Tür angelegt' : 'Fenster angelegt';
    }
    case 'add_person': {
      const id = uid('p');
      doc.people.push({ id, name: o.name, role: o.role ?? '', email: o.email, phone: o.phone });
      if (o.desk) seat(doc, id, findItem(doc, o.desk));
      return `Person ${o.name} angelegt`;
    }
    case 'add_item': {
      const { typeId, ...size } = SIZE[o.kind];
      const item: Omit<Item, 'x' | 'y'> = {
        id: uid('i'), kind: o.kind, name: o.name, ...size, rot: o.rotation ?? 0,
        ...(o.kind === 'rack' ? { rack: { units: o.units ?? 24, purpose: o.purpose ?? 'network' } } : {}),
      };
      let at: { x: number; y: number; siteId?: string };
      const site = inSite(doc, o.site);
      if (o.x !== undefined && o.y !== undefined) at = { ...site, ...(o.kind === 'outlet' ? placeOutlet(sitePlan(doc, siteIdOf(site)).rooms, { x: o.x, y: o.y }) : { x: snap(o.x, 5), y: snap(o.y, 5) }) };
      else if (o.room) {
        const room = findRoom(doc, o.room);
        at = { ...freeSpot(doc, room, item), ...(room.siteId && { siteId: room.siteId }) };
      }
      else return fail(`Für „${o.name}“ fehlt der Raum oder die Position.`);
      doc.items.push({ ...item, ...at });
      if (typeId) doc.devices.push({ id: uid('d'), typeId, name: o.name, itemId: item.id });
      return `${o.name} angelegt`;
    }
    case 'add_device': {
      if (!DEVICE_TYPES.some((t) => t.id === o.type)) return fail(`Den Gerätetyp „${o.type}“ gibt es nicht. Siehe list_device_types.`);
      const at = findItem(doc, o.at);
      const name = o.name ?? nextName(doc, o.type);
      if (doc.devices.some((d) => same(d.name, name) && !['blank', 'cable-guide'].includes(deviceType(d.typeId).category))) return fail(`Ein Gerät „${name}“ gibt es schon.`);
      if (!at.rack && deviceType(o.type).units) return fail(`${deviceType(o.type).model} gehört in einen Schrank, „${at.name}“ ist keiner.`);
      const unit = at.rack ? rackUnit(doc, at, o.type, o.unit) : undefined;
      doc.devices.push({ id: uid('d'), typeId: o.type, name, itemId: at.id, unit, ip: o.ip, mac: o.mac, serial: o.serial, firmware: o.firmware, bought: o.bought, note: o.note });
      return `${name} in ${at.name}${unit ? `, HE ${unit}` : ''} angelegt`;
    }
    case 'connect': {
      const a = findPort(doc, o.from);
      const b = findPort(doc, o.to);
      const label = (p: string) => `${resolvePort(doc, p)!.device.name}:${resolvePort(doc, p)!.def.key}`;
      const problem = connectProblem(doc, a, b);
      if (problem) return fail(`${label(a)} und ${label(b)}: ${problem}`);
      const cable = newCable(doc, a, b, o.color ?? '#2f7de1');
      assign(cable, { type: o.type, length: o.length, label: o.label });
      doc.cables.push(cable);
      return `Kabel ${label(a)} nach ${label(b)} gesteckt`;
    }
    case 'disconnect': {
      const id = findPort(doc, o.port);
      const cable = cableAt(doc, id) ?? fail(`An ${o.port.device} steckt dort kein Kabel.`);
      remove(doc, 'cable', cable.id);
      return `Kabel an ${o.port.device} abgezogen`;
    }
    case 'seat': {
      const person = findPerson(doc, o.person);
      const desk = o.desk === null ? undefined : findItem(doc, o.desk);
      if (desk) seat(doc, person.id, desk);
      else doc.items.forEach((i) => i.personId === person.id && delete i.personId);
      return desk ? `${person.name} sitzt an ${desk.name}` : `${person.name} hat keinen Platz mehr`;
    }
    case 'update_device': {
      const d = findDevice(doc, o.device);
      const before = d.name;
      if (o.at !== undefined || o.unit !== undefined) {
        const at = o.at === undefined ? itemOf(doc, d)! : findItem(doc, o.at);
        if (!at.rack && deviceType(d.typeId).units) return fail(`${d.name} gehört in einen Schrank, „${at.name}“ ist keiner.`);
        const unit = at.rack ? rackUnit(doc, at, d.typeId, o.unit, d.id) : undefined;
        d.itemId = at.id;
        if (unit === undefined) delete d.unit;
        else d.unit = unit;
      }
      assign(d, { name: o.name, ip: o.ip, mac: o.mac, serial: o.serial, firmware: o.firmware, bought: o.bought, note: o.note });
      return `${before} geändert`;
    }
    case 'update_person': {
      const p = findPerson(doc, o.person);
      const before = p.name;
      assign(p, { name: o.name, role: o.role, email: o.email, phone: o.phone });
      return `${before} geändert`;
    }
    case 'update_item': {
      const i = findItem(doc, o.item);
      const before = i.name;
      const own = doc.devices.filter((d) => d.itemId === i.id);
      if (o.name && own.length === 1 && own[0]!.name === i.name) own[0]!.name = o.name;
      assign(i, { name: o.name, x: o.x, y: o.y, rot: o.rotation });
      if (o.units) {
        if (!i.rack) return fail(`„${i.name}“ ist kein Schrank.`);
        i.rack.units = o.units;
      }
      return `${before} geändert`;
    }
    case 'update_room': {
      const r = findRoom(doc, o.room);
      const before = r.name;
      assign(r, { name: o.name, x: o.x, y: o.y, w: o.w, h: o.h });
      return `Raum ${before} geändert`;
    }
    case 'set_vlan': {
      const id = findPort(doc, o.port);
      if (o.vlan === null) delete doc.vlans[id];
      else doc.vlans[id] = o.vlan;
      return `VLAN an ${o.port.device} ${o.vlan === null ? 'entfernt' : `auf ${o.vlan} gesetzt`}`;
    }
    case 'add_service': {
      const device = findDevice(doc, o.device);
      const parent = o.inside === undefined ? undefined : findService(doc, o.inside);
      if (parent && parent.deviceId !== device.id) return fail(`„${parent.name}“ läuft nicht auf ${device.name}.`);
      if (doc.services.some((s) => same(s.name, o.name) && s.deviceId === device.id && s.parentId === parent?.id)) return fail(`„${o.name}“ gibt es auf ${device.name} schon.`);
      doc.services.push({ id: uid('s'), kind: o.kind, name: o.name, deviceId: device.id, ...(parent && { parentId: parent.id }), ...serviceData(doc, o) });
      return `${o.name} auf ${device.name}${parent ? ` in ${parent.name}` : ''} angelegt`;
    }
    case 'update_service': {
      const s = findService(doc, o.service);
      const before = s.name;
      assign(s, { name: o.name, ...serviceData(doc, o) });
      return `Dienst ${before} geändert`;
    }
    case 'add_maintenance': {
      const target = findTarget(doc, o.target);
      doc.tasks.push({
        id: uid('t'), title: o.title, targetId: target.id, due: o.due, everyMonths: o.every_months,
        steps: (o.steps ?? []).map((text) => ({ text, done: false })),
      });
      return `Wartung „${o.title}“ für ${target.name} geplant`;
    }
    case 'plan_security': {
      const added = planSecurity(doc, today(), o.templates);
      if (!added.length) return fail('Diese Sicherheitsaufgaben sind schon eingeplant, oder es gibt kein passendes Gerät.');
      return `${counted(added.length, 'Sicherheitsaufgabe', 'Sicherheitsaufgaben')} eingeplant: ${[...new Set(added.map((t) => t.title))].join(', ')}`;
    }
    case 'add_site': {
      if (siteList(doc).some((s) => same(s.name, o.name))) return fail(`Den Standort „${o.name}“ gibt es schon.`);
      const site: Site = { id: uid('site'), name: o.name, networks: [], floor: 'Erdgeschoss', trunkY: 200 };
      assign(site, siteData(o));
      doc.sites.push(site);
      return `Standort ${o.name} angelegt`;
    }
    case 'update_site': {
      const { id, name } = findSite(doc, o.site);
      assign(editSite(doc, id)!, { name: o.name, ...siteData(o) });
      return `Standort ${name} geändert`;
    }
    case 'add_tunnel': {
      const [a, b] = [findEnd(doc, o.from), findEnd(doc, o.to)];
      const problem = tunnelProblem(doc, a, b);
      if (problem) return fail(`${o.from} und ${o.to}: ${problem}`);
      const t: Tunnel = { id: uid('tu'), a, b, type: o.type, status: o.status ?? 'up' };
      assign(t, { name: o.name, note: o.note });
      doc.tunnels.push(t);
      return `Tunnel ${tunnelName(doc, t)} angelegt`;
    }
    case 'update_tunnel': {
      const t = findTunnel(doc, o.tunnel);
      const before = tunnelName(doc, t);
      assign(t, { name: o.name, type: o.type, status: o.status, note: o.note });
      return `Tunnel ${before} geändert`;
    }
    case 'add_uplink': {
      const site = o.site === undefined ? siteList(doc)[0]! : findSite(doc, o.site);
      const u: Uplink = { id: uid('up'), siteId: site.id, name: o.name, status: 'up' };
      assign(u, uplinkData(doc, site.id, o));
      doc.uplinks.push(u);
      return `Internetleitung ${o.name} in ${site.name} angelegt`;
    }
    case 'update_uplink': {
      const u = findUplink(doc, o.uplink);
      const before = uplinkName(doc, u);
      assign(u, { name: o.name, ...uplinkData(doc, u.siteId, o) });
      return `Internetleitung ${before} geändert`;
    }
    case 'remove': {
      const found = o.kind === 'tunnel' ? { id: findTunnel(doc, o.target).id, name: tunnelName(doc, findTunnel(doc, o.target)) }
        : { room: findRoom, item: findItem, device: findDevice, person: findPerson, service: findService, site: findSite, uplink: findUplink }[o.kind](doc, o.target);
      if (found.id === MAIN) return fail('Der erste Standort lässt sich nicht löschen.');
      const before = { devices: doc.devices, services: doc.services, cables: doc.cables.length, tasks: doc.tasks.length, tunnels: doc.tunnels.length };
      remove(doc, o.kind, found.id);
      // Wer freigibt, soll sehen, was alles mitgeht
      const left = new Set([...doc.devices, ...doc.services].map((d) => d.id));
      const also = [
        ...[...before.devices, ...before.services].filter((d) => !left.has(d.id) && d.id !== found.id).map((d) => d.name),
        counted(before.cables - doc.cables.length, 'Kabel', 'Kabel'),
        counted(before.tasks - doc.tasks.length, 'Wartung', 'Wartungen'),
        o.kind !== 'tunnel' && counted(before.tunnels - doc.tunnels.length, 'Tunnel', 'Tunnel'),
      ].filter(Boolean);
      return `${found.name} entfernt${also.length ? `, samt ${also.join(', ')}` : ''}`;
    }
  }
}

type ServiceInput = { [K in keyof typeof serviceFields]?: z.infer<(typeof serviceFields)[K]> };
const serviceData = (doc: Doc, o: ServiceInput): Partial<Service> => ({
  product: o.product, version: o.version, ip: o.ip, port: o.port, url: o.url, backup: o.backup, note: o.note,
  ownerId: o.owner && findPerson(doc, o.owner).id, dependsOn: o.depends_on?.map((r) => findService(doc, r).id),
});

function seat(doc: Doc, personId: string, desk: Item) {
  if (desk.kind !== 'desk') fail(`„${desk.name}“ ist kein Schreibtisch.`);
  const other = desk.personId && desk.personId !== personId && doc.people.find((p) => p.id === desk.personId);
  if (other) fail(`An „${desk.name}“ sitzt schon ${other.name}.`);
  doc.items.forEach((i) => i.personId === personId && delete i.personId);
  desk.personId = personId;
}

/** Führt alle Anweisungen aus. Scheitert eine, gilt keine, und der Fehler nennt ihre Nummer. */
export function runAll(doc: Doc, operations: Operation[]): { doc: Doc; done: string[] } {
  const next = structuredClone(doc);
  const done = operations.map((o, i) => {
    try {
      return run(next, o);
    } catch (e) {
      if (e instanceof OperationError) throw new OperationError(`Anweisung ${i + 1} (${o.op}): ${e.message}`);
      throw e;
    }
  });
  return { doc: next, done };
}

export interface MaintenanceNote {
  /** Titel oder ID einer geplanten Wartung */
  task?: string;
  /** Gerät oder Schrank, wenn keine Wartung geplant war */
  target?: string;
  note: string;
  stepsDone?: string[];
  result?: 'ok' | 'issues';
  date?: string;
}

/** Trägt eine erledigte Wartung ein. */
export function logMaintenance(doc: Doc, entry: MaintenanceNote, by: string): string {
  const on = entry.date ?? today();
  if (on > today()) return fail('Das Datum liegt in der Zukunft.');
  if (entry.task) {
    const task = pick(doc.tasks, entry.task, 'Wartung', (t) => t.title, (t) => findTarget(doc, t.targetId).name);
    const open = task.steps.filter((s) => !s.done && !entry.stepsDone?.some((d) => same(d, s.text)));
    if (open.length && entry.result !== 'issues') return fail(`Noch offen: ${open.map((s) => s.text).join(', ')}. Nenne in steps_done nur Schritte, die wirklich erledigt sind, oder melde result "issues".`);
    const { title, targetId } = task;
    task.steps.forEach((s) => (s.done ||= !open.includes(s)));
    completeTask(doc, task.id, by, entry.note, { date: on, result: entry.result });
    return `Wartung „${title}“ an ${findTarget(doc, targetId).name} abgeschlossen${entry.result === 'issues' ? ', Folgeaufgabe für den Mangel angelegt' : ''}`;
  }
  if (!entry.target) return fail('Gib eine geplante Wartung oder ein Gerät an.');
  const target = findTarget(doc, entry.target);
  (doc.history[target.id] ??= []).unshift({ id: uid('h'), date: on, text: entry.note, by });
  return `Eintrag bei ${target.name} gemacht`;
}

/** Wie `deviceLabel`, dazu der Standort */
export const deviceWhere = (doc: Doc, d: Device) => {
  const item = itemOf(doc, d);
  return [deviceLabel(doc, d), item?.name !== d.name && item?.name, d.unit && `HE ${d.unit}`, item && roomOf(doc, item)?.name].filter(Boolean).join(', ');
};
