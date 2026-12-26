import { MAIN, applyChanges, confirm, diff, entityKey, outdated, type Confirmed, type Doc } from '@infradesk/model';
import { create } from 'zustand';
import { ApiError, api, type Proposal, type Role } from '../api';
import { useStore } from './store';

/** Hält den Plan im Browser und den Stand auf dem Server gleich. */

type Status = 'saved' | 'saving' | 'offline';
export const useSync = create<{
  tenantId?: string;
  status: Status;
  /** Ändert sich, sobald ein Vorschlag dazukommt, wächst oder entschieden ist. Leer heißt: keiner offen. */
  proposals: string;
  /** Zählt, wie oft der Server einen neuen Stand bestätigt hat */
  confirmations: number;
}>()(() => ({ status: 'saved', proposals: '', confirmations: 0 }));

const DELAY = 250;
const RETRY = 3000;
const POLL = 3000;
/** Mehr nimmt der Browser beim Schließen der Seite nicht mehr an */
const KEEPALIVE_LIMIT = 60_000;

let seq = 0;
/** Was der Server zuletzt bestätigt hat */
let confirmed: Confirmed = new Map();
let confirmedDoc: Doc | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let running: Promise<void> | undefined;

interface Plan {
  seq: number;
  doc: Doc;
  revs: Record<string, number>;
  role: Role;
}

const dirty = () => {
  const { doc, preview } = useStore.getState();
  return confirmedDoc !== undefined && (preview?.before ?? doc) !== confirmedDoc;
};

async function load(tenantId: string, keepView: boolean) {
  const plan = await api<Plan>('GET', `/tenants/${tenantId}/plan`);
  confirmed = confirm(plan.doc, plan.revs);
  seq = plan.seq;
  confirmedDoc = plan.doc;
  useStore.setState({ readOnly: plan.role === 'view' });
  useStore.getState().loadDoc(plan.doc, keepView);
  useSync.setState((s) => ({ tenantId, status: 'saved', confirmations: s.confirmations + 1, proposals: s.tenantId === tenantId ? s.proposals : '' }));
}

async function send() {
  const { tenantId } = useSync.getState();
  while (tenantId && dirty()) {
    const { doc } = useStore.getState();
    const { changes, json } = diff(confirmed, doc);
    if (changes.length) {
      if (useSync.getState().status === 'saved') useSync.setState({ status: 'saving' });
      try {
        const res = await api<{ seq: number; revs: Record<string, number> }>('POST', `/tenants/${tenantId}/changes`, { changes });
        seq = res.seq;
        confirmed = new Map([...json].map(([key, text]) => [key, { json: text, rev: res.revs[key] ?? confirmed.get(key)!.rev }]));
        useSync.setState((s) => ({ confirmations: s.confirmations + 1 }));
      } catch (e) {
        // Abgelaufene Anmeldung: Die Änderung bleibt offen, bis jemand wieder angemeldet ist
        if (!(e instanceof ApiError) || e.status >= 500 || e.status === 401) throw e;
        if (e.status === 404) return restart();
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

/** Verwirft, was noch nicht gespeichert ist, und beginnt von vorn, etwa wenn der Zugang zum Kunden entzogen wurde. */
export function restart() {
  confirmedDoc = undefined;
  location.reload();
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
  await refresh();
}

/** Erst wenn die Datei im gespeicherten Plan steht, liefert der Server ihren Inhalt. */
export const useStored = (fileId: string) => useSync((s) => s.confirmations > 0 && confirmed.has(entityKey({ kind: 'file', id: fileId })));

/** Holt den neuen Stand, falls die KI oder ein anderes Fenster etwas geändert hat. */
async function refresh() {
  const { tenantId } = useSync.getState();
  if (!tenantId || running || dirty()) return;
  try {
    const now = await api<{ seq: number; proposals: string; role: Role }>('GET', `/tenants/${tenantId}/version`);
    if (useSync.getState().tenantId !== tenantId) return;
    if (now.proposals !== useSync.getState().proposals) useSync.setState({ proposals: now.proposals });
    const shown = useStore.getState().preview;
    if ((now.seq !== seq || (now.role === 'view') !== useStore.getState().readOnly) && !running && !dirty()) {
      await load(tenantId, true);
      if (shown) useStore.getState().say('Der Plan hat sich geändert, die Vorschau ist beendet.');
    } else if (shown && !now.proposals.split(',').includes(`${shown.id}:${shown.rev}`)) {
      useStore.getState().endPreview();
      useStore.getState().say('Der Vorschlag hat sich geändert. Bitte noch einmal ansehen.');
    }
  } catch (e) {
    if (e instanceof ApiError && e.status === 404 && !dirty()) restart();
    /* sonst beim nächsten Mal */
  }
}

/** Zeigt einen Vorschlag im Plan. Liefert false, wenn er nicht mehr zum Plan passt. */
export async function preview(p: Proposal): Promise<boolean> {
  useStore.getState().endPreview();
  if (!(await flush()) || !confirmedDoc || outdated(confirmed, p.changes).length) return false;
  const before = confirmedDoc;
  const marks = new Map(p.changes.filter((c) => c.data).map((c) => [c.id, confirmed.has(entityKey(c)) ? ('changed' as const) : ('new' as const)]));
  const doc = applyChanges(before, p.changes);
  useStore.getState().showPreview(doc, { id: p.id, rev: p.rev, before, marks });
  // Dorthin springen, wo etwas zu sehen ist
  const racks = new Set(p.changes.filter((c) => c.kind === 'device').map((c) => (c.data ?? before.devices.find((d) => d.id === c.id))?.itemId));
  const rack = racks.size === 1 ? doc.items.find((i) => i.rack && racks.has(i.id)) : undefined;
  const only = (kind: string) => p.changes.every((c) => c.kind === kind);
  const drawn = p.changes.some((c) => c.kind === 'room' || c.kind === 'opening' || (c.kind === 'item' && c.id !== rack?.id));
  const links = ['site', 'tunnel', 'uplink'];
  const between = p.changes.some((c) => links.includes(c.kind));
  const first = p.changes.map((c) => (c.data ?? {}) as { siteId?: string }).find((_, i) => ['room', 'item', 'opening'].includes(p.changes[i]!.kind));
  useStore.setState({ siteId: first?.siteId ?? MAIN });
  useStore.setState(between && !p.changes.some((c) => c.kind === 'room') ? { view: 'sites' } : only('service') ? { view: 'services' } : only('task') ? { view: 'maintenance' } : rack && !drawn ? { view: 'rack', rackId: rack.id } : { view: 'plan' });
  return true;
}

/** Übernimmt den Vorschlag, so wie er angezeigt wurde, oder lehnt ihn ab. */
export async function decide(p: Proposal, accept: boolean) {
  const { tenantId } = useSync.getState();
  if (!(await flush())) throw new Error('Die letzten Änderungen sind noch nicht gespeichert.');
  await api('POST', `/tenants/${tenantId}/proposals/${p.id}/${accept ? 'accept' : 'reject'}`, { rev: p.rev });
  useStore.getState().endPreview();
  await refresh();
}

useStore.subscribe((s, prev) => {
  if (s.doc === prev.doc || !dirty() || useSync.getState().status === 'offline') return;
  clearTimeout(timer);
  timer = setTimeout(flush, DELAY);
});
window.addEventListener('focus', refresh);
setInterval(() => document.visibilityState === 'visible' && void refresh(), POLL);
window.addEventListener('beforeunload', (e) => {
  if (!dirty()) return;
  const body = JSON.stringify({ changes: diff(confirmed, useStore.getState().doc).changes });
  const { tenantId, status } = useSync.getState();
  if (!running && status !== 'offline' && body.length < KEEPALIVE_LIMIT)
    void fetch(`/api/tenants/${tenantId}/changes`, { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json' }, body });
  else e.preventDefault();
});
