import { itemOf } from './graph';
import { SERVICE_KINDS } from './services';
import type { Device, Doc, Service } from './types';

/** Ein Gerät, das der Scan im Netz gefunden hat */
export interface FoundHost {
  /** MAC-Adresse, ersatzweise die IP-Adresse */
  key: string;
  ip: string;
  mac?: string;
  name?: string;
  ports: number[];
  firstSeen: string;
  lastSeen: string;
  ignored: boolean;
  /** Hat beim letzten Scan geantwortet */
  current: boolean;
}

export const PORT_NAMES: Record<number, string> = {
  22: 'SSH', 53: 'DNS', 80: 'Web', 135: 'Windows', 139: 'Windows', 443: 'Web', 445: 'Dateifreigabe', 515: 'Druck', 554: 'Kamera', 631: 'Druck', 1433: 'SQL Server',
  3306: 'MySQL', 3389: 'Remotedesktop', 5000: 'Synology', 5001: 'Synology', 5060: 'Telefonie', 5432: 'PostgreSQL', 5900: 'VNC', 8006: 'Proxmox', 8043: 'Omada', 8080: 'Web',
  8443: 'Web', 9100: 'Druck',
};
export const portNames = (ports: number[]) => ports.map((p) => (PORT_NAMES[p] ? `${PORT_NAMES[p]} (${p})` : `${p}`)).join(', ');

export const normMac = (mac?: string) => {
  const hex = mac?.toLowerCase().replace(/[^0-9a-f]/g, '') ?? '';
  return hex.length === 12 && hex !== '000000000000' && hex !== 'ffffffffffff' ? hex.match(/../g)!.join(':') : undefined;
};
/** Handys und neuere Notebooks würfeln ihre Adresse, sie taugt dann nicht zum Wiedererkennen */
export const isRandomMac = (mac: string) => (Number.parseInt(mac.slice(0, 2), 16) & 2) !== 0;

/** Wahrscheinlicher Gerätetyp nach offenen Ports, nur als Vorauswahl */
export function guessType(ports: number[]): string {
  const has = (...list: number[]) => list.some((p) => ports.includes(p));
  if (has(9100, 515)) return 'printer';
  if (has(8006)) return 'server-2u';
  if (has(5000, 5001) && has(445)) return 'nas-2u';
  if (has(5060)) return 'phone';
  if (has(53) && has(80, 443)) return 'router';
  if (has(1433, 3306, 5432)) return 'server-1u';
  return has(22) && !has(445, 3389) ? 'server-1u' : 'pc';
}

export type HostState =
  /** steht nicht im Plan */
  | 'new'
  /** steht im Plan, alles stimmt */
  | 'known'
  /** dasselbe Gerät hat eine andere IP-Adresse */
  | 'moved'
  /** unter der IP-Adresse antwortet ein anderes Gerät als im Plan */
  | 'conflict'
  /** IP-Adresse passt, die MAC-Adresse fehlt im Plan noch */
  | 'no-mac';

export interface Match {
  host: FoundHost;
  state: HostState;
  device?: Device;
  service?: Service;
}

export function matchHosts(doc: Doc, hosts: FoundHost[]): Match[] {
  const byMac = new Map(doc.devices.filter((d) => normMac(d.mac)).map((d) => [normMac(d.mac)!, d]));
  const byIp = new Map(doc.devices.filter((d) => d.ip?.trim()).map((d) => [d.ip!.trim(), d]));
  // Teilen sich VM und Dienst die Adresse, zählt die VM
  const services = new Map(
    doc.services
      .filter((s) => s.ip?.trim())
      .sort((a, b) => SERVICE_KINDS.indexOf(b.kind) - SERVICE_KINDS.indexOf(a.kind))
      .map((s) => [s.ip!.trim(), s]),
  );
  return hosts.map((host): Match => {
    const own = host.mac ? byMac.get(host.mac) : undefined;
    if (own) return { host, device: own, state: own.ip?.trim() === host.ip ? 'known' : 'moved' };
    const device = byIp.get(host.ip);
    if (device) return { host, device, state: !host.mac ? 'known' : normMac(device.mac) ? 'conflict' : 'no-mac' };
    // VMs haben eine eigene MAC-Adresse, stehen im Plan aber als Dienst
    const service = services.get(host.ip);
    return service ? { host, service, device: doc.devices.find((d) => d.id === service.deviceId), state: 'known' } : { host, state: 'new' };
  });
}

export const ipNumber = (ip: string): number | undefined => {
  const parts = ip.trim().split('.');
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p) || Number(p) > 255)) return undefined;
  return parts.reduce((n, p) => n * 256 + Number(p), 0);
};
export const isPrivateIp = (ip: string) => {
  const n = ipNumber(ip);
  if (n === undefined) return false;
  const inside = (net: string, bits: number) => Math.floor(n / 2 ** (32 - bits)) === Math.floor(ipNumber(net)! / 2 ** (32 - bits));
  return inside('10.0.0.0', 8) || inside('172.16.0.0', 12) || inside('192.168.0.0', 16);
};

/** Kleinste erlaubte Maske: 1024 Adressen */
export const MIN_BITS = 22;

/** Adressen eines privaten Netzes wie 192.168.1.0/24, oder ein Satz, warum das nicht geht */
export function networkHosts(cidr: string): string[] | string {
  const [ip = '', mask] = cidr.trim().split('/');
  const n = ipNumber(ip);
  const bits = Number(mask);
  if (n === undefined || !mask || !Number.isInteger(bits) || bits > 32) return 'Gib das Netz so an: 192.168.1.0/24';
  if (!isPrivateIp(ip)) return 'Gescannt werden nur private Netze (10.x, 172.16 bis 172.31, 192.168.x).';
  if (bits < MIN_BITS) return `Das Netz ist zu groß. Höchstens 1024 Adressen, also /${MIN_BITS} oder kleiner.`;
  const size = 2 ** (32 - bits);
  const start = Math.floor(n / size) * size;
  const edge = size > 2 ? 1 : 0;
  return Array.from({ length: size - 2 * edge }, (_, i) => {
    const x = start + edge + i;
    return [24, 16, 8, 0].map((s) => Math.floor(x / 2 ** s) % 256).join('.');
  });
}

/** Geräte des Plans, die in diesem Netz stehen sollten, aber nicht geantwortet haben */
export function silentDevices(doc: Doc, cidr: string, hosts: FoundHost[]): Device[] {
  const all = networkHosts(cidr);
  if (typeof all === 'string') return [];
  const inside = new Set(all);
  const seen = new Set(matchHosts(doc, hosts).filter((m) => !m.service && m.state !== 'conflict').map((m) => m.device?.id));
  return doc.devices.filter((d) => d.ip && inside.has(d.ip.trim()) && !seen.has(d.id) && itemOf(doc, d));
}
