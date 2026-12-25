import type { Doc, Service, ServiceKind } from './types';

/** Alles, was als Software auf einem Gerät läuft: Betriebssystem, VMs, Container, Dienste. */

export const SERVICE_KINDS = ['system', 'vm', 'container', 'service'] as const satisfies ServiceKind[];
export const SERVICE_LABEL: Record<ServiceKind, string> = {
  system: 'Betriebssystem', vm: 'Virtuelle Maschine', container: 'Container', service: 'Dienst',
};

/** Auswahl für das Feld „Produkt“. `id` ist die Kennung bei endoflife.date. */
export const PRODUCTS: { id: string; name: string }[] = [
  { id: 'debian', name: 'Debian' },
  { id: 'ubuntu', name: 'Ubuntu' },
  { id: 'rhel', name: 'Red Hat Enterprise Linux' },
  { id: 'rocky-linux', name: 'Rocky Linux' },
  { id: 'almalinux', name: 'AlmaLinux' },
  { id: 'windows-server', name: 'Windows Server' },
  { id: 'proxmox-ve', name: 'Proxmox VE' },
  { id: 'esxi', name: 'VMware ESXi' },
  { id: 'docker-engine', name: 'Docker Engine' },
  { id: 'kubernetes', name: 'Kubernetes' },
  { id: 'postgresql', name: 'PostgreSQL' },
  { id: 'mysql', name: 'MySQL' },
  { id: 'mariadb', name: 'MariaDB' },
  { id: 'mssqlserver', name: 'Microsoft SQL Server' },
  { id: 'mongodb', name: 'MongoDB' },
  { id: 'redis', name: 'Redis' },
  { id: 'nginx', name: 'nginx' },
  { id: 'apache-http-server', name: 'Apache HTTP Server' },
  { id: 'tomcat', name: 'Apache Tomcat' },
  { id: 'php', name: 'PHP' },
  { id: 'nodejs', name: 'Node.js' },
  { id: 'nextcloud', name: 'Nextcloud' },
  { id: 'gitlab', name: 'GitLab' },
  { id: 'grafana', name: 'Grafana' },
  { id: 'keycloak', name: 'Keycloak' },
  { id: 'opnsense', name: 'OPNsense' },
  { id: 'fortios', name: 'FortiOS' },
  { id: 'msexchange', name: 'Microsoft Exchange' },
];
export const productName = (id?: string) => (id ? (PRODUCTS.find((p) => p.id === id)?.name ?? id) : undefined);

/** Produkt und Version in einem Text, z. B. „Debian 12“ */
export const serviceSoftware = (s: Service) => [productName(s.product), s.version].filter(Boolean).join(' ');

/** Eine Versionsreihe eines Herstellers. `eol` ist das Ende der Sicherheitsupdates, null heißt unbekannt. */
export interface Cycle {
  cycle: string;
  eol: string | boolean | null;
  latest?: string;
}
export type Support = { state: 'ended' | 'soon' | 'ok'; until?: string; latest?: string };

/** Wie lange eine Version noch Sicherheitsupdates bekommt. undefined, wenn die Reihe nicht erkennbar ist. */
export function support(version: string | undefined, cycles: Cycle[] | undefined, today: string): Support | undefined {
  const v = version?.trim().toLowerCase().replace(/^v/, '');
  if (!v || !cycles) return undefined;
  const hit = cycles
    .filter((c) => v === c.cycle.toLowerCase() || v.startsWith(`${c.cycle.toLowerCase()}.`))
    .sort((a, b) => b.cycle.length - a.cycle.length)[0];
  if (!hit || hit.eol === null) return undefined;
  if (typeof hit.eol === 'boolean') return { state: hit.eol ? 'ended' : 'ok', latest: hit.latest };
  const days = (Date.parse(hit.eol) - Date.parse(today)) / 864e5;
  return { state: days < 0 ? 'ended' : days <= 180 ? 'soon' : 'ok', until: hit.eol, latest: hit.latest };
}

/** Dienste auf einem Gerät als Baum: Eltern vor Kindern, `depth` für die Einrückung */
export function serviceTree(doc: Doc, deviceId: string): { service: Service; depth: number }[] {
  const own = doc.services.filter((s) => s.deviceId === deviceId);
  const order = (s: Service) => SERVICE_KINDS.indexOf(s.kind);
  const below = (parentId: string | undefined, depth: number): { service: Service; depth: number }[] =>
    own
      .filter((s) => s.parentId === parentId)
      .sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name, 'de'))
      .flatMap((service) => [{ service, depth }, ...below(service.id, depth + 1)]);
  return below(undefined, 0);
}

/** Ein Dienst samt allem, was in ihm läuft */
export function withChildren(doc: Doc, serviceId: string): Set<string> {
  const ids = new Set([serviceId]);
  for (let size = 0; size !== ids.size; ) {
    size = ids.size;
    for (const s of doc.services) if (s.parentId && ids.has(s.parentId)) ids.add(s.id);
  }
  return ids;
}

/** Dienste, die nicht mehr gehen, wenn diese Geräte ausfallen oder unerreichbar sind */
export function lostServices(doc: Doc, devices: Set<string>): Set<string> {
  const lost = new Set(doc.services.filter((s) => devices.has(s.deviceId)).map((s) => s.id));
  for (let size = -1; size !== lost.size; ) {
    size = lost.size;
    for (const s of doc.services) if ((s.parentId && lost.has(s.parentId)) || s.dependsOn?.some((id) => lost.has(id))) lost.add(s.id);
  }
  return lost;
}
