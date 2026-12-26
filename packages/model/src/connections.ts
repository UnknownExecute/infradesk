import { DEVICE_TYPES, deviceType } from './catalog';
import { uid } from './commands';
import { normMac } from './scan';
import { serviceSoftware, withChildren } from './services';
import { siteOfDevice, tunnelEnd, tunnelName, tunnelProblem } from './sites';
import type { Category, Device, Doc, Service, Tunnel, TunnelType } from './types';

/** Was Proxmox, Firewalls, Omada und Docker über sich selbst sagen, und wie es in den Plan kommt. */

export type ConnectionKind = 'proxmox' | 'opnsense' | 'fortigate' | 'omada';

export const CONNECTIONS: Record<ConnectionKind, { label: string; port: number; user?: string; secret: string; help: string }> = {
  proxmox: {
    label: 'Proxmox', port: 8006, user: 'Token-ID', secret: 'Geheimnis',
    help: 'In Proxmox unter Rechenzentrum, Berechtigungen, API-Tokens anlegen, zum Beispiel infradesk@pve!lesen. Benutzer und Token brauchen auf dem Pfad / nur die Rolle PVEAuditor.',
  },
  opnsense: {
    label: 'OPNsense', port: 443, user: 'Schlüssel (key)', secret: 'Geheimnis (secret)',
    help: 'In OPNsense einen eigenen Benutzer anlegen und bei ihm einen API-Schlüssel erstellen. Er braucht nur „Lobby: Dashboard“, „Status: IPsec“ und „VPN: WireGuard: Status“.',
  },
  fortigate: {
    label: 'FortiGate', port: 443, secret: 'API-Token',
    help: 'Unter System, Administratoren einen REST API Admin anlegen. Sein Profil darf nur lesen, und nur die Adresse dieses InfraDesk ist als Trusted Host erlaubt.',
  },
  omada: {
    label: 'Omada Controller', port: 8043, user: 'Client-ID', secret: 'Client Secret',
    help: 'Im Controller unter Einstellungen, Plattform-Integration, Open API eine Anwendung mit „Client Credentials“ und einer Rolle nur zum Ansehen anlegen. Hardware-Controller antworten meist auf Port 443.',
  },
};
/** Minuten zwischen zwei automatischen Abrufen, 0 heißt nur auf Knopfdruck */
export const EVERY = [0, 5, 15, 60, 360, 1440];
export const CONNECTION_KINDS = Object.keys(CONNECTIONS) as ConnectionKind[];

export interface FoundService {
  kind: 'vm' | 'container';
  name: string;
  product?: string;
  version?: string;
  ip?: string;
  port?: number;
  running: boolean;
  /** Lief beim vorigen Abruf noch. Was schon immer aus ist, ist vermutlich mit Absicht aus. */
  stopped?: boolean;
}
export interface FoundMachine {
  /** Eindeutig innerhalb einer Anbindung */
  key: string;
  category: Extract<Category, 'server' | 'firewall' | 'router' | 'switch' | 'ap'>;
  name: string;
  model?: string;
  ip?: string;
  mac?: string;
  serial?: string;
  firmware?: string;
  system?: { name: string; product: string; version?: string };
  services: FoundService[];
  online: boolean;
}
export interface FoundTunnel {
  /** `key` der Firewall */
  machine: string;
  name: string;
  type: TunnelType;
  /** Fehlt, wenn es sich nicht sicher sagen lässt */
  up?: boolean;
  /** Adresse der Gegenstelle */
  remote?: string;
}
export interface Found {
  machines: FoundMachine[];
  tunnels: FoundTunnel[];
  /** Was sich nicht lesen ließ */
  notes: string[];
}

/** Merkt sich, welche VMs und Container seit einem früheren Abruf stehen geblieben sind. */
export function markStopped(found: Found, before: Found | null) {
  const old = new Map(before?.machines.flatMap((m) => m.services.map((s) => [`${s.kind} ${s.name}`, s])));
  for (const s of found.machines.flatMap((m) => m.services)) {
    const was = old.get(`${s.kind} ${s.name}`);
    if (!s.running && (was?.running || was?.stopped)) s.stopped = true;
  }
}

const same = (a?: string, b?: string) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
const short = (name: string) => name.split('.')[0]!;

/** Das Gerät im Plan, zu dem ein gefundenes gehört */
export function deviceOf(doc: Doc, m: FoundMachine): Device | undefined {
  const mac = normMac(m.mac);
  return (
    (mac && doc.devices.find((d) => normMac(d.mac) === mac)) ||
    doc.devices.find((d) => same(d.serial, m.serial)) ||
    doc.devices.find((d) => same(d.ip, m.ip)) ||
    doc.devices.find((d) => deviceType(d.typeId).category === m.category && (same(d.name, m.name) || same(d.name, short(m.name)))) ||
    undefined
  );
}

/** Passender Gerätetyp als Vorauswahl */
export function typeOf(m: FoundMachine): string {
  const plain = (s = '') => s.toLowerCase().replace(/^tl-/, '').replace(/[^a-z0-9]/g, '');
  const own = DEVICE_TYPES.filter((t) => t.category === m.category && t.vendor !== 'Standard' && plain(m.model).startsWith(plain(t.model))).sort((a, b) => b.model.length - a.model.length)[0];
  if (own) return own.id;
  if (m.category !== 'switch') return { server: 'server-1u', firewall: 'firewall-1u', router: 'router', ap: 'eap670' }[m.category];
  // Bei TP-Link stehen die Anschlüsse hinten: SG3428, SG2210MP
  const ports = Number(/\d\d(\d\d)/.exec(m.model ?? '')?.[1] ?? 24);
  return ports >= 48 ? 'switch-48' : ports > 12 ? 'switch-24' : 'switch-8';
}

/** Eine genauere Angabe im Plan bleibt: „12.5“ wird nicht zu „12“. */
const newer = (old: string | undefined, found: string | undefined) => !!found && old !== found && !old?.startsWith(`${found}.`);

/**
 * Trägt gefundene VMs und Container ein. `movable` sind Geräte, von denen sie umgezogen sein können.
 * Gelöscht wird nie etwas.
 */
function mergeServices(doc: Doc, deviceId: string, parentId: string | undefined, found: FoundService[], movable: string[] = []): string[] {
  const out: string[] = [];
  const taken = new Set<string>();
  for (const f of found) {
    const fits = (s: Service) => !taken.has(s.id) && s.kind === f.kind && s.parentId === parentId;
    const here = doc.services.filter((s) => fits(s) && s.deviceId === deviceId);
    const old =
      here.find((s) => same(s.name, f.name)) ??
      here.find((s) => !parentId && same(s.ip, f.ip) && !found.some((x) => same(x.name, s.name))) ??
      doc.services.find((s) => fits(s) && movable.includes(s.deviceId) && same(s.name, f.name));
    if (!old) {
      const s: Service = { id: uid('s'), kind: f.kind, name: f.name, deviceId };
      if (parentId) s.parentId = parentId;
      for (const k of ['product', 'version', 'ip', 'port'] as const) if (f[k] !== undefined) Object.assign(s, { [k]: f[k] });
      doc.services.push(s);
      taken.add(s.id);
      out.push(`${f.name} neu${serviceSoftware(s) ? ` (${serviceSoftware(s)})` : ''}`);
      continue;
    }
    taken.add(old.id);
    if (old.deviceId !== deviceId) {
      const from = doc.devices.find((d) => d.id === old.deviceId)?.name;
      const ids = withChildren(doc, old.id);
      for (const s of doc.services) if (ids.has(s.id)) s.deviceId = deviceId;
      out.push(`${old.name} ist von ${from} hierher umgezogen`);
    }
    const before = serviceSoftware(old);
    // Wechselt das Produkt, gilt die alte Version nicht mehr
    if (f.product && old.product !== f.product) {
      old.product = f.product;
      if (f.version) old.version = f.version;
      else delete old.version;
    } else if (newer(old.version, f.version)) old.version = f.version;
    if (serviceSoftware(old) !== before) out.push(`${old.name}: ${serviceSoftware(old)}${before ? ` statt ${before}` : ''}`);
    if (f.ip && !same(old.ip, f.ip)) {
      out.push(`${old.name}: IP-Adresse ${f.ip}${old.ip ? ` statt ${old.ip}` : ''}`);
      old.ip = f.ip;
    }
    if (f.port && !old.port) {
      out.push(`${old.name}: Port ${f.port}`);
      old.port = f.port;
    }
  }
  return out;
}

const FIELDS = { ip: 'IP-Adresse', mac: 'MAC-Adresse', serial: 'Seriennummer', firmware: 'Firmware' } as const;

/** Gleicht ein Gerät ab und beschreibt jede Änderung in einem Satz. Leer heißt: Der Plan stimmt. */
export function applyMachine(doc: Doc, deviceId: string, m: FoundMachine, all: FoundMachine[] = []): string[] {
  const d = doc.devices.find((x) => x.id === deviceId);
  if (!d) return [];
  const out: string[] = [];
  for (const key of ['ip', 'mac', 'serial', 'firmware'] as const) {
    const value = m[key];
    if (!value || (key === 'mac' ? normMac(d.mac) === normMac(value) : same(d[key], value))) continue;
    out.push(`${FIELDS[key]} ${value}${d[key] ? ` statt ${d[key]}` : ''}`);
    d[key] = value;
  }
  if (m.system) {
    const { name, product, version } = m.system;
    const old = doc.services.find((s) => s.deviceId === d.id && s.kind === 'system');
    if (!old) {
      doc.services.push({ id: uid('s'), kind: 'system', name, deviceId: d.id, product, ...(version && { version }) });
      out.push([name, version].filter(Boolean).join(' '));
    } else if (old.product !== product || newer(old.version, version)) {
      const before = serviceSoftware(old);
      old.product = product;
      if (version) old.version = version;
      out.push(`${serviceSoftware(old)}${before ? ` statt ${before}` : ''}`);
    }
  }
  const others = all.filter((x) => x.key !== m.key).map((x) => deviceOf(doc, x)?.id).filter((id) => id !== undefined);
  return [...out, ...mergeServices(doc, d.id, undefined, m.services, others)];
}

/** VMs und Container im Plan, die es auf dem Gerät nicht mehr gibt */
export function goneServices(doc: Doc, device: Device, all: FoundMachine[]): Service[] {
  const found = all.flatMap((m) => m.services);
  return doc.services.filter(
    (s) => s.deviceId === device.id && !s.parentId && (s.kind === 'vm' || s.kind === 'container') && !found.some((f) => f.kind === s.kind && (same(f.name, s.name) || same(f.ip, s.ip))),
  );
}

/* ---------- Tunnel ---------- */

/** Der Tunnel im Plan, der an diesem Gerät beginnt und zu dem gefundenen gehört */
export function tunnelOf(doc: Doc, device: Device, f: FoundTunnel): Tunnel | undefined {
  const site = siteOfDevice(doc, device);
  const mine = (id: string) => id === device.id || id === site;
  const here = doc.tunnels.filter((t) => mine(t.a) || mine(t.b));
  const far = (t: Tunnel) => {
    const end = tunnelEnd(doc, mine(t.a) ? t.b : t.a);
    return end ? [end.device?.ip, ...doc.uplinks.filter((u) => u.siteId === end.siteId).map((u) => u.ip)] : [];
  };
  return here.find((t) => same(tunnelName(doc, t), f.name)) ?? here.find((t) => far(t).some((ip) => same(ip, f.remote)));
}

const status = (f: FoundTunnel) => (f.up === undefined ? undefined : f.up ? ('up' as const) : ('down' as const));
/** Weicht der Zustand im Plan ab? Geplante Tunnel gelten erst als aktiv, wenn sie wirklich stehen. */
export const tunnelDiffers = (t: Tunnel, f: FoundTunnel) => status(f) !== undefined && t.status !== status(f) && !(t.status === 'planned' && !f.up);
export function applyTunnel(doc: Doc, id: string, f: FoundTunnel) {
  const t = doc.tunnels.find((x) => x.id === id);
  if (t) t.status = status(f) ?? t.status;
}
/**
 * Trägt den Tunnel zu einem anderen Standort ein. Gibt es dorthin schon einen ohne Namen, ist es derselbe.
 * Liefert den Grund, wenn es nicht geht.
 */
export function addFoundTunnel(doc: Doc, deviceId: string, siteId: string, f: FoundTunnel): string | undefined {
  const device = doc.devices.find((d) => d.id === deviceId);
  const ends = device && [siteOfDevice(doc, device), siteId].sort().join();
  const old = doc.tunnels.find((t) => !t.name && t.type === f.type && [t.a, t.b].map((e) => tunnelEnd(doc, e)?.siteId).sort().join() === ends);
  if (old) {
    old.name = f.name;
    old.status = status(f) ?? old.status;
    return undefined;
  }
  const problem = tunnelProblem(doc, deviceId, siteId);
  if (!problem) doc.tunnels.push({ id: uid('tu'), name: f.name, a: deviceId, b: siteId, type: f.type, status: status(f) ?? 'up' });
  return problem;
}

/* ---------- Docker ---------- */

export const DOCKER_COMMAND = "docker ps -a --format '{{json .}}'";

const IMAGES: Record<string, string> = {
  postgres: 'postgresql', mysql: 'mysql', mariadb: 'mariadb', mongo: 'mongodb', redis: 'redis', nginx: 'nginx', httpd: 'apache-http-server', tomcat: 'tomcat', php: 'php',
  node: 'nodejs', nextcloud: 'nextcloud', 'gitlab-ce': 'gitlab', 'gitlab-ee': 'gitlab', grafana: 'grafana', 'grafana-oss': 'grafana', keycloak: 'keycloak',
};

/** Liest die Ausgabe von DOCKER_COMMAND, oder erklärt, was daran nicht stimmt. */
export function parseDocker(text: string): FoundService[] | string {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('{'));
  if (!lines.length) return 'Das ist nicht die Ausgabe des Befehls. Jede Zeile beginnt mit einer geschweiften Klammer.';
  const out: FoundService[] = [];
  for (const line of lines) {
    let row: Record<string, unknown>;
    try {
      row = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return 'Eine Zeile ist abgeschnitten. Kopiere die Ausgabe bitte noch einmal vollständig.';
    }
    const get = (k: string) => (typeof row[k] === 'string' ? row[k] : '');
    const name = get('Names').split(',')[0]!.trim().slice(0, 200);
    if (!name) return 'In einer Zeile fehlt der Name des Containers.';
    const [image = '', tag] = get('Image').split('@')[0]!.split('/').at(-1)!.split(':');
    const port = Number(/:(\d+)->/.exec(get('Ports'))?.[1]);
    out.push({
      kind: 'container', name, running: get('State') === 'running' || /^up/i.test(get('Status')),
      ...(IMAGES[image] && { product: IMAGES[image] }), ...(/^v?\d/.test(tag ?? '') && { version: /^v?(\d+(?:\.\d+)*)/.exec(tag!)![1] }), ...(port && { port }),
    });
  }
  return out;
}

/** Trägt Container auf einem Gerät oder in einer VM ein. */
export const applyDocker = (doc: Doc, deviceId: string, parentId: string | undefined, found: FoundService[]) => mergeServices(doc, deviceId, parentId, found);
