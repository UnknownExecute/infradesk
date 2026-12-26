import type { Doc, HistoryEntry } from './types';

/**
 * Der Plan wird Objekt für Objekt gespeichert. So betrifft eine Änderung nur das, was sich
 * wirklich geändert hat, und jede Änderung lässt sich einzeln protokollieren.
 */
export const KINDS = ['settings', 'room', 'opening', 'person', 'item', 'device', 'cable', 'service', 'task', 'history', 'vlan', 'site', 'tunnel', 'uplink', 'file'] as const;
export type Kind = (typeof KINDS)[number];
export type Data = Record<string, unknown>;

export interface Entity {
  kind: Kind;
  id: string;
  data: Data;
}

/** `data: null` löscht. `base` ist die Version, auf der die Änderung beruht, 0 für neue Objekte. */
export interface Change {
  kind: Kind;
  id: string;
  base: number;
  data: Data | null;
}

export const entityKey = (e: { kind: string; id: string }) => `${e.kind}/${e.id}`;

const LISTS = {
  room: 'rooms',
  opening: 'openings',
  person: 'people',
  item: 'items',
  device: 'devices',
  cable: 'cables',
  service: 'services',
  task: 'tasks',
  site: 'sites',
  tunnel: 'tunnels',
  uplink: 'uplinks',
  file: 'files',
} as const satisfies Partial<Record<Kind, keyof Doc>>;

export function toEntities(doc: Doc): Entity[] {
  const out: Entity[] = [
    { kind: 'settings', id: 'main', data: { company: doc.company, floor: doc.floor, trunkY: doc.trunkY } },
  ];
  for (const [kind, list] of Object.entries(LISTS) as [keyof typeof LISTS, (typeof LISTS)[keyof typeof LISTS]][])
    for (const x of doc[list]) out.push({ kind, id: x.id, data: x as unknown as Data });
  // Ältestes zuerst, damit die Reihenfolge beim Speichern der Zeit entspricht
  for (const [targetId, list] of Object.entries(doc.history))
    for (const h of list.toReversed()) out.push({ kind: 'history', id: h.id, data: { ...h, targetId } });
  for (const [port, vlan] of Object.entries(doc.vlans)) out.push({ kind: 'vlan', id: port, data: { vlan } });
  return out;
}

/** Gegenstück zu `toEntities`. Erwartet die Objekte in der Reihenfolge, in der sie angelegt wurden. */
export function fromEntities(entities: Iterable<Entity>): Doc {
  const doc: Doc = {
    version: 1, company: '', floor: '', trunkY: 0,
    sites: [], tunnels: [], uplinks: [], rooms: [], openings: [], items: [], people: [], devices: [], cables: [], services: [], tasks: [], files: [],
    history: {}, vlans: {},
  };
  for (const { kind, id, data } of entities) {
    if (kind === 'settings') Object.assign(doc, data);
    else if (kind === 'vlan') doc.vlans[id] = data.vlan as number;
    else if (kind === 'history') {
      const { targetId, ...entry } = data;
      (doc.history[targetId as string] ??= []).unshift(entry as unknown as HistoryEntry);
    } else (doc[LISTS[kind]] as unknown[]).push(data);
  }
  return doc;
}

/** JSON mit sortierten Schlüsseln, damit gleiche Inhalte gleich aussehen. */
export const stable = (value: unknown): string =>
  JSON.stringify(value, (_, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );
