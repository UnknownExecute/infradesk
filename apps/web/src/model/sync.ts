import { entityKey, stable, toEntities, type Change, type Doc } from '@infradesk/model';
import { create } from 'zustand';
import { ApiError, api } from '../api';
import { useStore } from './store';

/** Hält den Plan im Browser und den Stand auf dem Server gleich. */

type Status = 'saved' | 'saving' | 'offline';
export const useSync = create<{ tenantId?: string; status: Status }>()(() => ({ status: 'saved' }));

const DELAY = 250;
const RETRY = 3000;
/** Mehr nimmt der Browser beim Schließen der Seite nicht mehr an */
const KEEPALIVE_LIMIT = 60_000;

let seq = 0;
/** Was der Server zuletzt bestätigt hat */
let confirmed = new Map<string, { json: string; rev: number }>();
let confirmedDoc: Doc | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let running: Promise<void> | undefined;

interface Plan {
  seq: number;
  doc: Doc;
  revs: Record<string, number>;
}

const dirty = () => confirmedDoc !== undefined && useStore.getState().doc !== confirmedDoc;

function pending(doc: Doc) {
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

async function load(tenantId: string, keepView: boolean) {
  const plan = await api<Plan>('GET', `/tenants/${tenantId}/plan`);
  confirmed = new Map(toEntities(plan.doc).map((e) => [entityKey(e), { json: stable(e.data), rev: plan.revs[entityKey(e)]! }]));
  seq = plan.seq;
  confirmedDoc = plan.doc;
  useStore.getState().loadDoc(plan.doc, keepView);
  useSync.setState({ tenantId, status: 'saved' });
}

async function send() {
  const { tenantId } = useSync.getState();
  while (tenantId && dirty()) {
    const { doc } = useStore.getState();
    const { changes, json } = pending(doc);
    if (changes.length) {
      if (useSync.getState().status === 'saved') useSync.setState({ status: 'saving' });
      try {
        const res = await api<{ seq: number; revs: Record<string, number> }>('POST', `/tenants/${tenantId}/changes`, { changes });
        seq = res.seq;
        confirmed = new Map([...json].map(([key, text]) => [key, { json: text, rev: res.revs[key] ?? confirmed.get(key)!.rev }]));
      } catch (e) {
        if (!(e instanceof ApiError) || e.status >= 500) throw e;
        // Der Server lehnt diese Änderung dauerhaft ab, also gilt wieder sein Stand
        await load(tenantId, true);
        useStore.getState().say(
          e.status === 409
            ? 'Der Plan wurde anderswo geändert und ist neu geladen. Bitte deine letzte Änderung prüfen.'
            : `Nicht gespeichert: ${e.message}`,
        );
        return;
      }
    }
    confirmedDoc = doc;
  }
  useSync.setState({ status: 'saved' });
}

/** Speichert sofort. Liefert false, wenn der Server nicht erreichbar ist. */
export async function flush(): Promise<boolean> {
  clearTimeout(timer);
  running ??= send()
    .catch(() => {
      useSync.setState({ status: 'offline' });
      timer = setTimeout(flush, RETRY);
    })
    .finally(() => (running = undefined));
  await running;
  return !dirty();
}

export async function openTenant(tenantId: string) {
  if (!(await flush())) throw new Error('Die letzten Änderungen sind noch nicht gespeichert.');
  await load(tenantId, false);
}

/** Holt den neuen Stand, falls der Plan in einem anderen Fenster geändert wurde. */
async function refresh() {
  const { tenantId } = useSync.getState();
  if (!tenantId || running || dirty()) return;
  try {
    const now = await api<{ seq: number }>('GET', `/tenants/${tenantId}/version`);
    if (now.seq !== seq && !running && !dirty() && useSync.getState().tenantId === tenantId) await load(tenantId, true);
  } catch {
    /* beim nächsten Mal */
  }
}

useStore.subscribe((s, prev) => {
  if (s.doc === prev.doc || !dirty() || useSync.getState().status === 'offline') return;
  clearTimeout(timer);
  timer = setTimeout(flush, DELAY);
});
window.addEventListener('focus', refresh);
window.addEventListener('beforeunload', (e) => {
  if (!dirty()) return;
  const body = JSON.stringify({ changes: pending(useStore.getState().doc).changes });
  const { tenantId, status } = useSync.getState();
  if (!running && status !== 'offline' && body.length < KEEPALIVE_LIMIT)
    void fetch(`/api/tenants/${tenantId}/changes`, { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json' }, body });
  else e.preventDefault();
});
