import { useMutation, useQuery } from '@tanstack/react-query';
import { Activity, ExternalLink, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import {
  PRODUCTS, SERVICE_KINDS, SERVICE_LABEL, deviceType, roomOf, itemOf, serviceSoftware, serviceTree, support, today, uid, withChildren,
  type Cycle, type Device, type Doc, type Service, type Support,
} from '@infradesk/model';
import { api } from '../api';
import { locked, removeSelection, showDevice, useStore } from '../model/store';
import { flush, useSync } from '../model/sync';
import { Tasks } from '../panels/Inspector';
import { Button, Dialog, Field, formatDate } from '../ui/kit';
import { Filter, norm, Page } from './tables';
import { useAgents, useIsServer } from './agents';

/** Geräte, auf denen Software läuft, die man dokumentieren will */
export const isHost = (d: Device) => ['server', 'nas'].includes(deviceType(d.typeId).category);

/** Sicherheitsupdates je Produkt. Ohne Internet fehlen sie einfach. */
export function useSupport() {
  const services = useStore((s) => s.doc.services);
  const products = [...new Set(services.map((s) => s.product).filter((p) => p !== undefined))].sort().join(',');
  const { data } = useQuery({
    queryKey: ['support', products],
    queryFn: () => api<Record<string, Cycle[]>>('GET', `/support?products=${products}`),
    enabled: !!products,
    staleTime: 3600e3,
    placeholderData: (old) => old,
  });
  return (s: Service) => (s.product ? support(s.version, data?.[s.product], today()) : undefined);
}

export function SupportBadge({ value }: { value?: Support }) {
  if (!value || value.state === 'ok') return null;
  const ended = value.state === 'ended';
  return (
    <span className={`rounded-md px-1.5 py-0.5 text-[13px] font-medium whitespace-nowrap ${ended ? 'bg-bad/10 text-bad' : 'bg-warn/10 text-warn'}`}>
      {ended ? 'Keine Sicherheitsupdates mehr' : `Sicherheitsupdates bis ${formatDate(value.until!)}`}
    </span>
  );
}

export const addService = (deviceId: string, parentId?: string) => {
  const { doc, update } = useStore.getState();
  const first = !doc.services.some((s) => s.deviceId === deviceId);
  const s: Service = { id: uid('s'), kind: first ? 'system' : 'service', name: first ? 'Betriebssystem' : 'Neuer Dienst', deviceId, ...(parentId && { parentId }) };
  update((d) => void d.services.push(s));
  if (!locked()) useStore.setState({ serviceId: s.id });
};

export function ServiceList({ deviceId, compact, reachable }: { deviceId: string; compact?: boolean; reachable?: Record<string, boolean> }) {
  const doc = useStore((s) => s.doc);
  const marks = useStore((s) => s.preview?.marks);
  const supportOf = useSupport();
  return (
    <ul>
      {serviceTree(doc, deviceId).map(({ service: s, depth }) => (
        <li key={s.id} className="flex items-center gap-1" style={{ paddingLeft: depth * (compact ? 14 : 24) }}>
          <button
            type="button"
            onClick={() => useStore.setState({ serviceId: s.id })}
            className={`flex min-h-10 min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-0.5 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-sunk ${marks?.has(s.id) ? 'ring-2 ring-[#16a35a]' : ''}`}
          >
            <span className="font-medium">{s.name}</span>
            <span className="text-soft">{[SERVICE_LABEL[s.kind], serviceSoftware(s) === s.name ? '' : serviceSoftware(s), !compact && s.ip && `${s.ip}${s.port ? `:${s.port}` : ''}`].filter(Boolean).join(', ')}</span>
            <SupportBadge value={supportOf(s)} />
            {reachable?.[s.id] !== undefined && (
              <span className={`text-[13px] font-medium ${reachable[s.id] ? 'text-[#0f7a42] dark:text-[#4fd18b]' : 'text-bad'}`}>{reachable[s.id] ? 'antwortet' : 'antwortet nicht'}</span>
            )}
          </button>
          {s.url && (
            <a href={s.url} target="_blank" rel="noreferrer" aria-label={`${s.name} öffnen`} title={s.url} className="grid size-9 shrink-0 place-items-center rounded-lg hover:bg-sunk">
              <ExternalLink size={16} />
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}

export function ServicesView() {
  const admin = useStore((s) => s.admin);
  const server = useIsServer();
  const agents = useAgents();
  const doc = useStore((s) => s.doc);
  const [q, setQ] = useState('');
  const supportOf = useSupport();
  const tenantId = useSync((s) => s.tenantId);
  const check = useMutation({
    mutationFn: async () => {
      await flush();
      return api<Record<string, boolean>>('POST', `/tenants/${tenantId}/services/check`);
    },
    onSuccess: (r) => !Object.keys(r).length && useStore.getState().say('Trage bei den Diensten IP-Adresse und Port ein, dann lassen sie sich prüfen.'),
    onError: (e) => useStore.getState().say(e.message),
  });
  const hosts = doc.devices.filter((d) => isHost(d) || doc.services.some((s) => s.deviceId === d.id));
  const person = (id?: string) => doc.people.find((p) => p.id === id)?.name ?? '';
  const shown = hosts.filter((d) => {
    const all = doc.services.filter((s) => s.deviceId === d.id).map((s) => `${s.name} ${serviceSoftware(s)} ${s.ip ?? ''} ${person(s.ownerId)}`);
    return norm(`${d.name} ${d.ip ?? ''} ${all.join(' ')}`).includes(norm(q));
  });
  const ended = doc.services.filter((s) => supportOf(s)?.state === 'ended').length;
  const unsaved = doc.services.filter((s) => ['vm', 'service', 'container'].includes(s.kind) && !s.backup && !savedByParent(doc, s)).length;
  const info = [`${doc.services.length} ${doc.services.length === 1 ? 'Eintrag' : 'Einträge'} auf ${hosts.length} Geräten`, ended && `${ended} ohne Sicherheitsupdates`, unsaved && `${unsaved} ohne eingetragene Sicherung`];
  return (
    <Page title="Dienste" info={info.filter(Boolean).join(', ')} tools={
        <>
          {admin && (!server || agents.length > 0) && (
            <Button icon={<Activity size={16} />} disabled={check.isPending} onClick={() => check.mutate()}>
              {check.isPending ? 'Wird geprüft' : 'Erreichbarkeit prüfen'}
            </Button>
          )}
          <Filter value={q} onChange={setQ} placeholder="Dienst, Server oder IP" />
        </>
      }
    >
      <div className="grid items-start gap-5 lg:grid-cols-2">
        {shown.map((d) => (
          <section key={d.id} aria-label={d.name} className="rounded-2xl border border-line p-4">
            <header className="mb-2 flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">
                  <button type="button" onClick={() => showDevice(d.id)} className="underline-offset-4 hover:underline">
                    {d.name}
                  </button>
                </h2>
                <p className="text-sm text-soft">{[deviceType(d.typeId).model, d.ip, itemOf(doc, d) && roomOf(doc, itemOf(doc, d)!)?.name].filter(Boolean).join(', ')}</p>
              </div>
              <Button icon={<Plus size={16} />} aria-label={`Dienst auf ${d.name} anlegen`} onClick={() => addService(d.id)}>
                Dienst
              </Button>
            </header>
            <ServiceList deviceId={d.id} reachable={check.data} />
          </section>
        ))}
      </div>
      {!hosts.length && <p className="py-10 text-center text-soft">Stelle zuerst einen Server oder Speicher in einen Schrank. Seine Dienste erscheinen dann hier.</p>}
      {hosts.length > 0 && !shown.length && <p className="py-10 text-center text-soft">Nichts gefunden.</p>}
    </Page>
  );
}

/** Wird die VM gesichert, ist auch gesichert, was in ihr läuft */
function savedByParent(doc: Doc, s: Service): boolean {
  const parent = doc.services.find((x) => x.id === s.parentId);
  return !!parent && (!!parent.backup || savedByParent(doc, parent));
}

type TextKey = 'version' | 'ip' | 'backup' | 'note';

export function ServiceDialog({ id }: { id: string }) {
  const doc = useStore((s) => s.doc);
  const { update, endGesture, say } = useStore.getState();
  const supportOf = useSupport();
  const s = doc.services.find((x) => x.id === id);
  const [url, setUrl] = useState(s?.url ?? '');
  const [port, setPort] = useState(`${s?.port ?? ''}`);
  const close = () => useStore.setState({ serviceId: undefined });
  if (!s) return null;
  const change = (patch: Partial<Service>, tag?: string) =>
    update((d) => {
      const x = d.services.find((y) => y.id === id)!;
      Object.assign(x, patch);
      for (const k of Object.keys(patch) as (keyof Service)[]) if (x[k] === undefined) delete x[k];
    }, tag && `s-${tag}-${id}`);
  const text = (key: TextKey, label: string, placeholder?: string) => (
    <Field label={label}>
      <input className="field" placeholder={placeholder} maxLength={200} value={s[key] ?? ''} onChange={(e) => change({ [key]: e.target.value || undefined }, key)} />
    </Field>
  );
  const own = withChildren(doc, id);
  const parents = doc.services.filter((x) => x.deviceId === s.deviceId && !own.has(x.id) && (x.kind === 'vm' || x.kind === 'container'));
  const others = doc.services.filter((x) => !own.has(x.id) && x.kind !== 'system');
  const state = supportOf(s);
  const saveUrl = () => {
    const v = url.trim();
    const full = v && !/^https?:\/\//i.test(v) ? `https://${v}` : v;
    if (full && !URL.canParse(full)) return say('Das ist keine gültige Adresse.');
    setUrl(full);
    change({ url: full || undefined });
  };
  const savePort = () => {
    const n = Number(port);
    if (port && !(Number.isInteger(n) && n > 0 && n < 65536)) return (setPort(`${s.port ?? ''}`), say('Ports gehen von 1 bis 65535.'));
    change({ port: port ? n : undefined });
  };
  return (
    <Dialog title={`${SERVICE_LABEL[s.kind]} auf ${doc.devices.find((d) => d.id === s.deviceId)?.name ?? ''}`} onClose={close} wide>
      <div className="space-y-4" onBlur={endGesture}>
        <Field label="Name">
          <input className="field text-base font-semibold" maxLength={200} value={s.name} onChange={(e) => change({ name: e.target.value }, 'name')} />
        </Field>
        <div className="grid grid-cols-2 gap-2.5">
          <Field label="Art">
            <select className="field" value={s.kind} onChange={(e) => change({ kind: e.target.value as Service['kind'] })}>
              {SERVICE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {SERVICE_LABEL[k]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Läuft in">
            <select className="field" value={s.parentId ?? ''} onChange={(e) => change({ parentId: e.target.value || undefined })}>
              <option value="">direkt auf dem Gerät</option>
              {parents.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Produkt">
            <select className="field" value={s.product ?? ''} onChange={(e) => change({ product: e.target.value || undefined })}>
              <option value="">anderes</option>
              {s.product && !PRODUCTS.some((p) => p.id === s.product) && <option value={s.product}>{s.product}</option>}
              {PRODUCTS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          {text('version', 'Version', 'z. B. 12')}
        </div>
        {state && (
          <p className={`text-sm ${state.state === 'ended' ? 'text-bad' : state.state === 'soon' ? 'text-warn' : 'text-soft'}`}>
            {state.state === 'ended' ? 'Für diese Version gibt es keine Sicherheitsupdates mehr' : 'Diese Version bekommt noch Sicherheitsupdates'}
            {state.until && (state.state === 'ended' ? `, seit ${formatDate(state.until)}` : ` bis ${formatDate(state.until)}`)}.{state.latest && ` Neueste in dieser Reihe: ${state.latest}.`} Quelle: endoflife.date
          </p>
        )}
        <div className="grid grid-cols-[1fr_110px] gap-2.5">
          {text('ip', 'IP-Adresse')}
          <Field label="Port">
            <input className="field" inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value.trim())} onBlur={savePort} />
          </Field>
        </div>
        <Field label="Adresse der Oberfläche">
          <input className="field" placeholder="https://" maxLength={500} value={url} onChange={(e) => setUrl(e.target.value)} onBlur={saveUrl} />
        </Field>
        <div className="grid grid-cols-2 gap-2.5">
          <Field label="Verantwortlich">
            <select className="field" value={s.ownerId ?? ''} onChange={(e) => change({ ownerId: e.target.value || undefined })}>
              <option value="">niemand eingetragen</option>
              {doc.people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          {text('backup', 'Sicherung', 'wie oft und wohin')}
        </div>
        {others.length > 0 && (
          <fieldset>
            <legend className="mb-1 text-[13px] text-soft">Braucht diese Dienste</legend>
            <div className="grid max-h-36 gap-x-4 overflow-y-auto sm:grid-cols-2">
              {others.map((o) => (
                <label key={o.id} className="flex min-h-8 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-4 accent-ink"
                    checked={s.dependsOn?.includes(o.id) ?? false}
                    onChange={(e) => {
                      const next = [...(s.dependsOn ?? []).filter((x) => x !== o.id), ...(e.target.checked ? [o.id] : [])];
                      change({ dependsOn: next.length ? next : undefined });
                    }}
                  />
                  {o.name}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <Field label="Notizen (keine Passwörter, nur wo sie liegen)">
          <textarea className="field" rows={2} value={s.note ?? ''} onChange={(e) => change({ note: e.target.value || undefined }, 'note')} />
        </Field>
        <div className="-mx-4">
          <Tasks targetId={id} />
        </div>
        <div className="flex justify-between">
          <Button variant="danger" icon={<Trash2 size={16} />} onClick={() => (close(), removeSelection({ type: 'service', id }))}>
            {own.size > 1 ? `Löschen, samt ${own.size - 1} darin` : 'Löschen'}
          </Button>
          <Button variant="solid" onClick={close}>
            Fertig
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
