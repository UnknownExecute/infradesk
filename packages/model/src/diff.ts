import { entityKey, fromEntities, stable, toEntities, type Change, type Entity } from './entities';
import type { Doc } from './types';

/** Gespeicherter Stand je Objekt: Inhalt und Version */
export type Confirmed = Map<string, { json: string; rev: number }>;

export const confirm = (doc: Doc, revs: Record<string, number>): Confirmed =>
  new Map(toEntities(doc).map((e) => [entityKey(e), { json: stable(e.data), rev: revs[entityKey(e)]! }]));

/** Änderungen, die aus dem gespeicherten Stand `doc` machen. `json` ist der Inhalt je Objekt danach. */
export function diff(confirmed: Confirmed, doc: Doc) {
  const changes: Change[] = [];
  const json = new Map<string, string>();
  for (const e of toEntities(doc)) {
    const key = entityKey(e);
    const text = stable(e.data);
    json.set(key, text);
    const old = confirmed.get(key);
    if (old?.json !== text) changes.push({ ...e, base: old?.rev ?? 0 });
  }
  for (const [key, old] of confirmed) {
    if (json.has(key)) continue;
    const cut = key.indexOf('/');
    changes.push({ kind: key.slice(0, cut) as Change['kind'], id: key.slice(cut + 1), base: old.rev, data: null });
  }
  return { changes, json };
}

export function applyChanges(doc: Doc, changes: Change[]): Doc {
  const map = new Map<string, Entity>(toEntities(doc).map((e) => [entityKey(e), e]));
  for (const { kind, id, data } of changes) {
    if (data) map.set(entityKey({ kind, id }), { kind, id, data });
    else map.delete(entityKey({ kind, id }));
  }
  return structuredClone(fromEntities(map.values()));
}

/** Objekte, die seit dem Erstellen der Änderungen anderswo geändert wurden */
export const outdated = (confirmed: Confirmed, changes: Change[]) =>
  changes.filter((c) => {
    const now = confirmed.get(entityKey(c));
    return (now?.rev ?? 0) !== c.base && now?.json !== (c.data ? stable(c.data) : undefined);
  });
