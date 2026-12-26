import { deviceType } from './catalog';
import { cableAt, freeAt, resolvePort, splitPort } from './graph';
import { withChildren } from './services';
import { MAIN, siteIdOf, siteOfDevice } from './sites';
import type { Cable, Check, Doc } from './types';

/** Fachliche Änderungen am Plan, gleich für Oberfläche und KI. */

export const uid = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

const isoDate = (d: Date) => `${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, '0')}-${`${d.getDate()}`.padStart(2, '0')}`;
export const today = () => isoDate(new Date());

/** Der Verlauf bleibt als Nachweis und merkt sich, wozu er gehörte. */
const keepHistory = (doc: Doc, gone: { id: string; name: string }[]) => {
  for (const { id, name } of gone) doc.history[id]?.forEach((h) => (h.target = name));
};

const dropServices = (doc: Doc, ids: Set<string>) => {
  keepHistory(doc, doc.services.filter((s) => ids.has(s.id)));
  doc.services = doc.services.filter((s) => !ids.has(s.id));
  for (const s of doc.services) {
    if (!s.dependsOn?.some((id) => ids.has(id))) continue;
    s.dependsOn = s.dependsOn.filter((id) => !ids.has(id));
  }
  doc.tasks = doc.tasks.filter((t) => !ids.has(t.targetId));
  doc.files = doc.files.filter((f) => !ids.has(f.targetId));
};

const dropDevices = (doc: Doc, ids: Set<string>) => {
  const gone = (port: string) => ids.has(splitPort(port)[0]);
  // Der Tunnel bleibt und endet vorerst am Standort
  for (const t of doc.tunnels)
    for (const end of ['a', 'b'] as const) {
      const device = ids.has(t[end]) && doc.devices.find((d) => d.id === t[end]);
      if (device) t[end] = siteOfDevice(doc, device);
    }
  for (const u of doc.uplinks) if (u.deviceId && ids.has(u.deviceId)) delete u.deviceId;
  keepHistory(doc, doc.devices.filter((d) => ids.has(d.id)));
  doc.devices = doc.devices.filter((d) => !ids.has(d.id));
  doc.cables = doc.cables.filter((c) => !gone(c.a) && !gone(c.b));
  dropServices(doc, new Set(doc.services.filter((s) => ids.has(s.deviceId)).map((s) => s.id)));
  doc.tasks = doc.tasks.filter((t) => !ids.has(t.targetId));
  doc.files = doc.files.filter((f) => !ids.has(f.targetId));
  for (const k of Object.keys(doc.vlans)) if (gone(k)) delete doc.vlans[k];
};

export type Removable = 'item' | 'device' | 'cable' | 'room' | 'opening' | 'person' | 'service' | 'site' | 'tunnel' | 'uplink' | 'file';

/** Entfernt ein Objekt samt allem, was ohne es nicht bestehen kann. */
export function remove(doc: Doc, type: Removable, id: string) {
  if (type === 'site') {
    // Der erste Standort ist der Plan selbst
    if (id === MAIN) return;
    for (const i of doc.items.filter((x) => siteIdOf(x) === id)) remove(doc, 'item', i.id);
    doc.rooms = doc.rooms.filter((x) => siteIdOf(x) !== id);
    doc.openings = doc.openings.filter((x) => siteIdOf(x) !== id);
    doc.uplinks = doc.uplinks.filter((u) => u.siteId !== id);
    doc.tunnels = doc.tunnels.filter((t) => t.a !== id && t.b !== id);
    doc.sites = doc.sites.filter((s) => s.id !== id);
    doc.files = doc.files.filter((f) => f.targetId !== id);
  } else if (type === 'file') doc.files = doc.files.filter((f) => f.id !== id);
  else if (type === 'tunnel') doc.tunnels = doc.tunnels.filter((t) => t.id !== id);
  else if (type === 'uplink') doc.uplinks = doc.uplinks.filter((u) => u.id !== id);
  else if (type === 'item') {
    dropDevices(doc, new Set(doc.devices.filter((d) => d.itemId === id).map((d) => d.id)));
    keepHistory(doc, doc.items.filter((i) => i.id === id));
    doc.items = doc.items.filter((i) => i.id !== id);
    doc.tasks = doc.tasks.filter((t) => t.targetId !== id);
    doc.files = doc.files.filter((f) => f.targetId !== id);
  } else if (type === 'device') dropDevices(doc, new Set([id]));
  else if (type === 'service') dropServices(doc, withChildren(doc, id));
  else if (type === 'cable') doc.cables = doc.cables.filter((c) => c.id !== id);
  else if (type === 'room') doc.rooms = doc.rooms.filter((r) => r.id !== id);
  else if (type === 'opening') doc.openings = doc.openings.filter((o) => o.id !== id);
  else {
    doc.people = doc.people.filter((p) => p.id !== id);
    doc.items.forEach((i) => i.personId === id && delete i.personId);
    doc.services.forEach((s) => s.ownerId === id && delete s.ownerId);
  }
}

const PREFIX: Partial<Record<string, string>> = {
  switch: 'SW', router: 'RT', firewall: 'FW', server: 'SRV', nas: 'NAS', ups: 'USV', pc: 'PC', laptop: 'NB', phone: 'TEL',
  printer: 'DR', ap: 'AP', tv: 'TV',
};

/** Nächster freier Name nach dem Muster SW-03. */
export function nextName(doc: Doc, typeId: string) {
  const type = deviceType(typeId);
  const prefix = PREFIX[type.category];
  if (!prefix) {
    if (type.category !== 'patch') return type.model;
    const used = new Set(doc.devices.map((d) => d.name));
    const letter = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].find((l) => !used.has(`Patchfeld ${l}`));
    return `Patchfeld ${letter ?? doc.devices.length}`;
  }
  const max = Math.max(
    0,
    ...doc.devices.map((d) => Number(new RegExp(`^${prefix}-(\\d+)`).exec(d.name)?.[1] ?? 0)),
  );
  return `${prefix}-${`${max + 1}`.padStart(2, '0')}`;
}

export function firstFree(doc: Doc, rackId: string, size: number) {
  const units = doc.items.find((i) => i.id === rackId)?.rack?.units ?? 0;
  for (let u = units - size + 1; u >= 1; u--) if (freeAt(doc, rackId, u, size)) return u;
  return undefined;
}

/** Warum zwei Ports nicht zusammenpassen, sonst undefined. */
export function connectProblem(doc: Doc, a: string, b: string): string | undefined {
  const pa = resolvePort(doc, a);
  const pb = resolvePort(doc, b);
  if (!pa || !pb) return 'Diesen Port gibt es nicht mehr.';
  if (pa.device.id === pb.device.id) return 'Beide Ports gehören zum selben Gerät.';
  if (siteOfDevice(doc, pa.device) !== siteOfDevice(doc, pb.device)) return 'Die Geräte stehen an verschiedenen Standorten. Dafür gibt es Tunnel.';
  if ((pa.def.kind === 'sfp') !== (pb.def.kind === 'sfp'))
    return 'SFP und RJ45 passen nicht zusammen.';
  if (cableAt(doc, a) || cableAt(doc, b)) return 'An diesem Port steckt schon ein Kabel.';
  return undefined;
}

/** Neues Kabel mit passendem Typ. Verkabelung in der Wand ist grau und Cat7. */
export function newCable(doc: Doc, a: string, b: string, color: string): Cable {
  const pa = resolvePort(doc, a)!.def;
  const inWall = pa.side === 'rear' && !!pa.through && !!resolvePort(doc, b)!.def.through;
  return { id: uid('c'), a, b, color: inWall ? '#8b9096' : color, type: pa.kind === 'sfp' ? 'LWL' : inWall ? 'Cat7' : 'Cat6a' };
}

export function addMonths(date: string, months: number) {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const last = new Date(y, m - 1 + months + 1, 0).getDate();
  return isoDate(new Date(y, m - 1 + months, Math.min(d, last)));
}

/** Tage, bis ein Mangel behoben sein soll */
const FIX_WITHIN = 14;

/**
 * Schließt eine Wartung ab: Eintrag im Verlauf und nächster Termin.
 * Bei Mängeln entsteht eine Folgeaufgabe, damit sie nicht liegen bleiben.
 */
export function completeTask(doc: Doc, taskId: string, by: string, note: string, { date = today(), result = 'ok' as Check['result'] } = {}) {
  const t = doc.tasks.find((x) => x.id === taskId)!;
  const text = note.trim();
  (doc.history[t.targetId] ??= []).unshift({
    id: uid('h'), date, by, text: text ? `${t.title}: ${text}` : t.title,
    check: { title: t.title, result, due: t.due, steps: structuredClone(t.steps), ...(t.template && { template: t.template }) },
  });
  if (t.everyMonths > 0) {
    t.due = addMonths(date, t.everyMonths);
    t.steps.forEach((s) => (s.done = false));
  } else doc.tasks = doc.tasks.filter((x) => x.id !== taskId);
  if (result === 'issues') {
    const [y, m, d] = date.split('-').map(Number) as [number, number, number];
    const title = t.title.startsWith('Mangel beheben') ? t.title : `Mangel beheben: ${t.title}`;
    doc.tasks.push({ id: uid('t'), title: title.slice(0, 200), targetId: t.targetId, due: isoDate(new Date(y, m - 1, d + FIX_WITHIN)), everyMonths: 0, steps: [{ text: text.slice(0, 500), done: false }] });
  }
}
