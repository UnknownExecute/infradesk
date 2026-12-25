import { deviceType } from './catalog';
import { itemOf, roomOf } from './graph';
import { ipNumber } from './scan';
import type { Device, Doc, Item, LinkStatus, Site, Tunnel, TunnelType, Uplink } from './types';

/** Der erste Standort. Räume und Möbel ohne `siteId` gehören zu ihm. */
export const MAIN = 'main';

export const TUNNEL_LABEL: Record<TunnelType, string> = {
  ipsec: 'IPsec', wireguard: 'WireGuard', openvpn: 'OpenVPN', sdwan: 'SD-WAN', line: 'Standleitung', other: 'Verbindung',
};
export const TUNNEL_TYPES = Object.keys(TUNNEL_LABEL) as TunnelType[];
export const STATUS_LABEL: Record<LinkStatus, string> = { up: 'aktiv', down: 'gestört', planned: 'geplant' };
export const LINK_STATUS = Object.keys(STATUS_LABEL) as LinkStatus[];

/** Alle Standorte, der erste immer zuerst, auch wenn er noch keine eigenen Angaben hat */
export function siteList(doc: Doc): Site[] {
  const main = doc.sites.find((s) => s.id === MAIN) ?? { id: MAIN, name: 'Hauptstandort', networks: [] };
  return [main, ...doc.sites.filter((s) => s.id !== MAIN)];
}
export const siteById = (doc: Doc, id: string) => siteList(doc).find((s) => s.id === id);

/** Zum Ändern: legt die Angaben des ersten Standorts an, falls es sie noch nicht gibt */
export function editSite(doc: Doc, id: string): Site | undefined {
  const found = doc.sites.find((s) => s.id === id);
  if (found || id !== MAIN) return found;
  const main = siteList(doc)[0]!;
  doc.sites.unshift(main);
  return doc.sites[0];
}

export const siteIdOf = (x: { siteId?: string } | undefined) => x?.siteId ?? MAIN;
export const siteOfDevice = (doc: Doc, device: Device) => siteIdOf(itemOf(doc, device));

/** Der Plan, wie er an einem Standort aussieht. Geräte und Kabel bleiben vollständig. */
export function sitePlan(doc: Doc, siteId: string): Doc {
  const here = (x: { siteId?: string }) => siteIdOf(x) === siteId;
  const site = siteId === MAIN ? undefined : doc.sites.find((s) => s.id === siteId);
  return {
    ...doc,
    floor: site ? (site.floor ?? '') : doc.floor,
    trunkY: site ? (site.trunkY ?? 0) : doc.trunkY,
    rooms: doc.rooms.filter(here), openings: doc.openings.filter(here), items: doc.items.filter(here),
  };
}

export const isGateway = (d: Device) => ['router', 'firewall'].includes(deviceType(d.typeId).category);
export const gatewaysOf = (doc: Doc, siteId: string) => doc.devices.filter((d) => isGateway(d) && siteOfDevice(doc, d) === siteId);

export interface TunnelEnd {
  siteId: string;
  /** Fehlt, wenn nur der Standort bekannt ist */
  device?: Device;
}
/** Ein Ende eines Tunnels ist ein Gerät oder ein Standort. */
export function tunnelEnd(doc: Doc, id: string): TunnelEnd | undefined {
  const device = doc.devices.find((d) => d.id === id);
  if (device) return { siteId: siteOfDevice(doc, device), device };
  return siteById(doc, id) && { siteId: id };
}
export const tunnelsAt = (doc: Doc, siteId: string) => doc.tunnels.filter((t) => [t.a, t.b].some((e) => tunnelEnd(doc, e)?.siteId === siteId));

/** Das Ende eines Tunnels an der Gegenseite von `siteId` */
export const otherEnd = (doc: Doc, t: Tunnel, siteId: string) => {
  const a = tunnelEnd(doc, t.a);
  return a?.siteId === siteId ? tunnelEnd(doc, t.b) : a;
};

export const tunnelName = (doc: Doc, t: Tunnel) =>
  t.name || [t.a, t.b].map((e) => siteById(doc, tunnelEnd(doc, e)?.siteId ?? '')?.name ?? 'unbekannt').join(' – ');
export const uplinkName = (doc: Doc, u: Uplink) => u.name || `Internet ${siteById(doc, u.siteId)?.name ?? ''}`.trim();

/** Warum sich zwei Enden nicht verbinden lassen, sonst undefined */
export function tunnelProblem(doc: Doc, a: string, b: string): string | undefined {
  const [x, y] = [tunnelEnd(doc, a), tunnelEnd(doc, b)];
  if (!x || !y) return 'Diesen Standort oder dieses Gerät gibt es nicht mehr.';
  if (x.siteId === y.siteId) return 'Ein Tunnel verbindet zwei verschiedene Standorte.';
  if ([x, y].some((e) => e.device && !isGateway(e.device))) return 'Tunnel enden an einem Router oder einer Firewall.';
  if (doc.tunnels.some((t) => (t.a === a && t.b === b) || (t.a === b && t.b === a))) return 'Zwischen diesen beiden gibt es schon einen Tunnel.';
  return undefined;
}

/* ---------- Ausfall ---------- */

export interface SiteImpact {
  /** Tunnel, die durch den Ausfall wegfallen */
  tunnels: Set<string>;
  /** Standorte, die den ersten Standort nicht mehr erreichen */
  cut: Set<string>;
  /** Standorte ohne Internet */
  internet: Set<string>;
}

/** Was zwischen den Standorten passiert, wenn ein Gerät, ein Tunnel oder eine Internetleitung ausfällt */
export function siteImpact(doc: Doc, failed: string): SiteImpact {
  const state = (out?: string) => {
    const lineUp = (u: Uplink) => u.status === 'up' && u.id !== out && (u.deviceId === undefined || u.deviceId !== out);
    /** Ist keine Leitung eingetragen, gilt das Gerät als verbunden */
    const online = (id: string) => {
      if (id === out) return false;
      const end = tunnelEnd(doc, id);
      if (!end) return false;
      const lines = doc.uplinks.filter((u) => u.siteId === end.siteId && (!end.device || !u.deviceId || u.deviceId === id));
      return !lines.length || lines.some(lineUp);
    };
    const alive = doc.tunnels.filter((t) => t.status === 'up' && t.id !== out && online(t.a) && online(t.b));
    const seen = new Set([MAIN]);
    for (let size = 0; size !== seen.size; ) {
      size = seen.size;
      for (const t of alive) {
        const [a, b] = [tunnelEnd(doc, t.a)!.siteId, tunnelEnd(doc, t.b)!.siteId];
        if (seen.has(a)) seen.add(b);
        if (seen.has(b)) seen.add(a);
      }
    }
    return { alive: new Set(alive.map((t) => t.id)), seen, internet: new Set(doc.uplinks.filter(lineUp).map((u) => u.siteId)) };
  };
  const [before, after] = [state(), state(failed)];
  const lost = (x: Set<string>, y: Set<string>) => new Set([...x].filter((id) => !y.has(id)));
  return { tunnels: lost(before.alive, after.alive), cut: lost(before.seen, after.seen), internet: lost(before.internet, after.internet) };
}

/* ---------- IP-Bereiche ---------- */

/** Anfang und Ende eines Netzes wie 192.168.1.0/24, undefined bei falscher Schreibweise */
export function parseNetwork(text: string): [number, number] | undefined {
  const m = /^([\d.]+)\/(\d{1,2})$/.exec(text.trim());
  const ip = m && ipNumber(m[1]!);
  const bits = Number(m?.[2]);
  if (ip === null || ip === undefined || bits > 32) return undefined;
  const size = 2 ** (32 - bits);
  const start = Math.floor(ip / size) * size;
  return [start, start + size - 1];
}

export interface NetworkConflict {
  a: Site;
  b: Site;
  /** Die beiden Netze, die sich überschneiden */
  networks: [string, string];
}

/** Verbundene Standorte, die denselben IP-Bereich nutzen. Zwischen ihnen lässt sich nicht richtig routen. */
export function networkConflicts(doc: Doc): NetworkConflict[] {
  const sites = siteList(doc);
  const group = new Map(sites.map((s) => [s.id, s.id]));
  for (const t of doc.tunnels) {
    const [a, b] = [tunnelEnd(doc, t.a), tunnelEnd(doc, t.b)];
    if (!a || !b) continue;
    const [from, to] = [group.get(b.siteId)!, group.get(a.siteId)!];
    for (const [id, g] of group) if (g === from) group.set(id, to);
  }
  const out: NetworkConflict[] = [];
  sites.forEach((a, i) => {
    for (const b of sites.slice(i + 1)) {
      if (group.get(a.id) !== group.get(b.id)) continue;
      for (const x of a.networks)
        for (const y of b.networks) {
          const [p, q] = [parseNetwork(x), parseNetwork(y)];
          if (p && q && p[0] <= q[1] && q[0] <= p[1]) out.push({ a, b, networks: [x, y] });
        }
    }
  });
  return out;
}

/** Freier Platz für ein neues Gerät neben dem Gebäude */
export function besidePlan(doc: Doc, siteId: string): Pick<Item, 'x' | 'y'> {
  const { rooms, items } = sitePlan(doc, siteId);
  if (!rooms.length && !items.length) return { x: 0, y: 0 };
  if (rooms[0] && !items.some((i) => i.kind === 'gateway')) return { x: rooms[0].x + 45, y: rooms[0].y + rooms[0].h - 60 };
  const boxes = [...rooms, ...items.map((i) => ({ x: i.x - i.w / 2, y: i.y - i.h / 2, w: i.w, h: i.h }))];
  return { x: Math.min(...boxes.map((b) => b.x)) + 30 + 70 * items.filter((i) => i.kind === 'gateway').length, y: Math.max(...boxes.map((b) => b.y + b.h)) + 50 };
}

/** Raum eines Möbels, bei mehreren Standorten mit dem Ort dahinter */
export const placeName = (doc: Doc, item: Item) =>
  [roomOf(doc, item)?.name, siteList(doc).length > 1 && siteById(doc, siteIdOf(item))?.name].filter(Boolean).join(', ') || undefined;
