import { deviceType } from './catalog';
import type { Cable, Device, Doc, Item, PortDef } from './types';

export const portId = (deviceId: string, key: string) => `${deviceId}:${key}`;
export const splitPort = (id: string): [string, string] => {
  const i = id.lastIndexOf(':');
  return [id.slice(0, i), id.slice(i + 1)];
};

export interface PortRef {
  id: string;
  device: Device;
  def: PortDef;
}

export function resolvePort(doc: Doc, id: string): PortRef | undefined {
  const [deviceId, key] = splitPort(id);
  const device = doc.devices.find((d) => d.id === deviceId);
  const def = device && deviceType(device.typeId).ports.find((p) => p.key === key);
  return device && def ? { id, device, def } : undefined;
}

export function cableAt(doc: Doc, port: string): Cable | undefined {
  return doc.cables.find((c) => c.a === port || c.b === port);
}

export interface Trace {
  /** Ports in Reihenfolge des Kabelwegs */
  ports: string[];
  cables: string[];
}

/** Folgt dem Kabel ab `start` in beide Richtungen, durch Patchfelder und Dosen hindurch. */
export function trace(doc: Doc, start: string): Trace {
  const through = (id: string) => {
    const p = resolvePort(doc, id);
    return p?.def.through ? portId(p.device.id, p.def.through) : undefined;
  };
  const walk = (from: string) => {
    const ports: string[] = [];
    const cables: string[] = [];
    let at = from;
    for (;;) {
      const cable = cableAt(doc, at);
      if (!cable || cables.includes(cable.id)) break;
      const other = cable.a === at ? cable.b : cable.a;
      cables.push(cable.id);
      ports.push(other);
      const next = through(other);
      if (!next) break;
      ports.push(next);
      at = next;
    }
    return { ports, cables };
  };
  const ahead = walk(start);
  const partner = through(start);
  const back = partner ? walk(partner) : { ports: [], cables: [] };
  return {
    ports: [...back.ports.toReversed(), ...(partner ? [partner] : []), start, ...ahead.ports],
    cables: [...back.cables.toReversed(), ...ahead.cables],
  };
}

/** Endgerät am anderen Ende eines Ports, sofern verkabelt. */
export function farEnd(doc: Doc, port: string): PortRef | undefined {
  const t = trace(doc, port);
  if (t.cables.length === 0) return undefined;
  const first = t.ports[0]!;
  const last = t.ports[t.ports.length - 1]!;
  const [own] = splitPort(port);
  return resolvePort(doc, splitPort(last)[0] === own ? first : last);
}

export const itemOf = (doc: Doc, device: Device): Item | undefined =>
  doc.items.find((i) => i.id === device.itemId);

export function roomOf(doc: Doc, item: { x: number; y: number; siteId?: string }) {
  return doc.rooms.find(
    (r) => r.siteId === item.siteId && item.x >= r.x && item.x <= r.x + r.w && item.y >= r.y && item.y <= r.y + r.h,
  );
}

export function personOf(doc: Doc, device: Device) {
  const item = itemOf(doc, device);
  return item?.personId ? doc.people.find((p) => p.id === item.personId) : undefined;
}

/** Sprechender Name des Geräts samt Nutzer, z. B. „PC-07 (Anna Berger)“. */
export function deviceLabel(doc: Doc, device: Device) {
  const person = personOf(doc, device);
  return person ? `${device.name} (${person.name})` : device.name;
}

const GATEWAY = new Set(['router', 'firewall']);
const INFRA = new Set(['switch', ...GATEWAY]);

/**
 * Geräte, die keine Verbindung mehr zum Router haben, wenn `failed` ausfällt.
 * An Standorten ohne Router zählt jeder verbleibende Switch als Ausgangspunkt.
 */
export function outage(doc: Doc, failed: string): Set<string> {
  const reach = (without?: string) => {
    const neighbours = new Map<string, Set<string>>();
    for (const device of doc.devices) {
      if (device.id === without || deviceType(device.typeId).ports.some((p) => p.through)) continue;
      for (const p of deviceType(device.typeId).ports) {
        const end = farEnd(doc, portId(device.id, p.key));
        if (!end || end.device.id === without || end.def.through) continue;
        const set = neighbours.get(device.id) ?? new Set<string>();
        set.add(end.device.id);
        neighbours.set(device.id, set);
      }
    }
    const category = (id: string) =>
      deviceType(doc.devices.find((d) => d.id === id)!.typeId).category;
    const site = (d: Device) => itemOf(doc, d)?.siteId;
    const routed = new Set(doc.devices.filter((d) => GATEWAY.has(category(d.id))).map(site));
    const queue = doc.devices
      .filter((d) => d.id !== without && (routed.has(site(d)) ? GATEWAY.has(category(d.id)) : category(d.id) === 'switch'))
      .map((d) => d.id);
    const seen = new Set(queue);
    while (queue.length) {
      const id = queue.shift()!;
      // Endgeräte leiten nicht weiter
      if (!INFRA.has(category(id))) continue;
      for (const n of neighbours.get(id) ?? []) if (!seen.has(n)) (seen.add(n), queue.push(n));
    }
    return seen;
  };
  const before = reach();
  const after = reach(failed);
  return new Set([...before].filter((id) => id !== failed && !after.has(id)));
}

/** Belegte Höheneinheiten eines Schranks, ohne `except`. */
export function freeAt(doc: Doc, rackId: string, unit: number, size: number, except?: string) {
  const rack = doc.items.find((i) => i.id === rackId)?.rack;
  if (!rack || unit < 1 || unit + size - 1 > rack.units) return false;
  return !doc.devices.some((d) => {
    if (d.itemId !== rackId || d.id === except || d.unit === undefined) return false;
    const h = deviceType(d.typeId).units;
    return unit < d.unit + h && d.unit < unit + size;
  });
}

/** Freie Anschlüsse eines Möbels. An der Dose zuerst die, die schon zum Schrank durchverbunden sind. */
export function freePorts(doc: Doc, itemId: string, side: PortDef['side'] = 'front'): PortRef[] {
  const wired = (p: PortRef) => !!p.def.through && !!cableAt(doc, portId(p.device.id, p.def.through));
  return doc.devices
    .filter((d) => d.itemId === itemId)
    .flatMap((device) => deviceType(device.typeId).ports.map((def) => ({ id: portId(device.id, def.key), device, def })))
    .filter((p) => (!p.def.through || p.def.side === side) && !cableAt(doc, p.id))
    .sort((a, b) => Number(wired(b)) - Number(wired(a)));
}
