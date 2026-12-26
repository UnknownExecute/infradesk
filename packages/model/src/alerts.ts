import { CONNECTIONS, deviceOf, tunnelOf, type ConnectionKind, type Found } from './connections';
import { deviceWhere, findTarget } from './operations';
import { serviceSoftware, support, type Cycle } from './services';
import { tunnelName } from './sites';
import type { Doc } from './types';

/** Was gerade nicht stimmt. Berechnet aus dem Plan und dem, was Geräte zuletzt gemeldet haben. */

/** bad: etwas ist ausgefallen, warn: bald kümmern, info: steht an */
export type AlertLevel = 'bad' | 'warn' | 'info';
export type AlertTarget = { type: 'device' | 'service' | 'task' | 'tunnel'; id: string } | { type: 'connections' };
export interface Condition {
  /** Bleibt gleich, solange dieselbe Sache besteht */
  key: string;
  level: AlertLevel;
  title: string;
  text: string;
  target?: AlertTarget;
}
export interface Alert extends Condition {
  since: string;
  resolvedAt: string | null;
  mutedBy: string | null;
}

export interface Observed {
  connections: { id: string; kind: ConnectionKind; host: string; found: Found | null; failures: number; error: string | null }[];
  agents: { id: string; name: string; silent: boolean }[];
  /** Dienste, die schon einmal geantwortet haben und jetzt wiederholt nicht mehr */
  deadServices: string[];
  cycles: Record<string, Cycle[]>;
}

/** Eine einzelne Störung beim Abrufen ist noch keine Warnung wert */
export const FAILURES = 2;
const SOON = 7;
const SUPPORT_SOON = 30;
const german = (iso: string) => iso.split('-').reverse().map(Number).join('.');
const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 864e5);

export function conditions(doc: Doc, seen: Observed, today: string): Condition[] {
  const out = new Map<string, Condition>();
  const add = (c: Condition) => void (out.has(c.key) || out.set(c.key, c));

  for (const a of seen.agents)
    if (a.silent) add({ key: `agent:${a.id}`, level: 'bad', title: `Programm „${a.name}“ meldet sich nicht`, text: 'Der Computer beim Kunden ist aus, ohne Internet, oder das Programm läuft nicht mehr. Bis dahin sind seine Angaben veraltet.', target: { type: 'connections' } });

  for (const c of seen.connections) {
    const label = CONNECTIONS[c.kind].label;
    if (c.failures >= FAILURES) add({ key: `connection:${c.id}`, level: 'warn', title: `${label} ${c.host} lässt sich nicht abrufen`, text: c.error ?? '', target: { type: 'connections' } });
    for (const m of c.found?.machines ?? []) {
      const device = deviceOf(doc, m);
      const target: AlertTarget = device ? { type: 'device', id: device.id } : { type: 'connections' };
      const place = device ? deviceWhere(doc, device) : 'nicht im Plan';
      if (!m.online) {
        add({ key: `machine:${c.id}:${m.key}`, level: 'bad', title: `${device?.name ?? m.name} ist nicht verbunden`, text: `Laut ${label}, ${place}`, target });
        continue;
      }
      for (const s of m.services.filter((x) => x.stopped)) {
        const known = device && doc.services.find((x) => x.deviceId === device.id && x.kind === s.kind && x.name.trim().toLowerCase() === s.name.trim().toLowerCase());
        add({
          key: `stopped:${c.id}:${s.kind}:${s.name}`, level: 'bad', title: `${s.name} läuft nicht mehr`, text: `${s.kind === 'vm' ? 'VM' : 'Container'} auf ${device?.name ?? m.name}, lief beim letzten Mal noch`,
          target: known ? { type: 'service', id: known.id } : target,
        });
      }
    }
    for (const t of c.found?.tunnels ?? []) {
      if (t.up !== false) continue;
      const machine = c.found!.machines.find((m) => m.key === t.machine);
      const device = machine && deviceOf(doc, machine);
      const known = device && tunnelOf(doc, device, t);
      if (known?.status === 'planned') continue;
      // Melden beide Firewalls denselben Tunnel, ist es eine Störung
      add({
        key: known ? `tunnel:${known.id}` : `tunnel:${c.id}:${t.machine}:${t.type}:${t.name}`, level: 'bad', title: `Tunnel ${known ? tunnelName(doc, known) : t.name} ist getrennt`,
        text: `Laut ${label} ${device?.name ?? machine?.name ?? c.host}`, target: known ? { type: 'tunnel', id: known.id } : { type: 'connections' },
      });
    }
  }

  const on = (id: string) => doc.devices.find((d) => d.id === id)?.name ?? '';
  for (const s of doc.services) {
    const target = { type: 'service', id: s.id } as const;
    if (seen.deadServices.includes(s.id)) add({ key: `port:${s.id}`, level: 'bad', title: `${s.name} antwortet nicht`, text: `${s.ip}, Port ${s.port}, auf ${on(s.deviceId)}`, target });
    const left = s.product ? support(s.version, seen.cycles[s.product], today) : undefined;
    if (left?.state === 'ended') add({ key: `support:${s.id}`, level: 'warn', title: `${s.name} bekommt keine Sicherheitsupdates mehr`, text: `${serviceSoftware(s)} auf ${on(s.deviceId)}${left.until ? `, seit ${german(left.until)}` : ''}`, target });
    else if (left?.until && days(today, left.until) <= SUPPORT_SOON) add({ key: `support:${s.id}`, level: 'warn', title: `${s.name}: Sicherheitsupdates enden bald`, text: `${serviceSoftware(s)} auf ${on(s.deviceId)}, bis ${german(left.until)}`, target });
  }

  for (const t of doc.tasks) {
    const left = days(today, t.due);
    if (left > SOON) continue;
    add({
      key: `task:${t.id}`, level: left < 0 ? 'warn' : 'info', title: left < 0 ? `Wartung überfällig: ${t.title}` : `Wartung steht an: ${t.title}`, text: `${findTarget(doc, t.targetId).name}, fällig am ${german(t.due)}`,
      target: { type: 'task', id: t.id },
    });
  }
  return [...out.values()];
}
