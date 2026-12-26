import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Container, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import {
  CATEGORY_LABEL, CONNECTIONS, CONNECTION_KINDS, DOCKER_COMMAND, EVERY, STATUS_LABEL, addFoundTunnel, applyDocker, applyMachine, applyTunnel, deviceOf, deviceLabel, goneServices, parseDocker,
  siteList, siteOfDevice, tunnelDiffers, tunnelName, tunnelOf, typeOf, type ConnectionKind, type Device, type Found, type FoundMachine, type FoundTunnel,
} from '@infradesk/model';
import { api } from '../api';
import { locked, showDevice, useStore } from '../model/store';
import { useSync } from '../model/sync';
import { Button, Dialog, Field } from '../ui/kit';
import { AgentSelect, AgentsSection, useAgents, useIsServer } from './agents';
import { AdoptDialog, type Finding } from './network';
import { isHost } from './services';

interface Connection {
  id: string;
  kind: ConnectionKind;
  host: string;
  port: number;
  sites: string[] | null;
  choices: string[] | null;
  found: Found | null;
  fetchedAt: string | null;
  error: string | null;
  agentId: string | null;
  every: number;
}

const EVERY_LABEL: Record<number, string> = { 0: 'Nur auf Knopfdruck', 5: 'Alle 5 Minuten', 15: 'Alle 15 Minuten', 60: 'Jede Stunde', 360: 'Alle 6 Stunden', 1440: 'Einmal am Tag' };
const everyOptions = EVERY.map((m) => (
  <option key={m} value={m}>
    {EVERY_LABEL[m]}
  </option>
));

const when = new Intl.DateTimeFormat('de-AT', { dateStyle: 'medium', timeStyle: 'short' });
const say = (text: string) => !locked() && useStore.getState().say(text);
const update = (change: Parameters<ReturnType<typeof useStore.getState>['update']>[0]) => useStore.getState().update(change);

function Problem({ error }: { error: Error | null }) {
  return error && (
    <p role="alert" className="text-sm text-bad">
      {error.message}
    </p>
  );
}

function AddDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const tenantId = useSync((s) => s.tenantId);
  const [kind, setKind] = useState<ConnectionKind>('proxmox');
  const [address, setAddress] = useState('');
  const [user, setUser] = useState('');
  const [secret, setSecret] = useState('');
  const agents = useAgents();
  const server = useIsServer();
  const [agent, setAgent] = useState(() => agents.find((a) => a.online)?.id ?? '');
  // Auf dem eigenen Computer nur auf Wunsch, er ist nicht immer an und nicht immer im Netz des Kunden
  const [every, setEvery] = useState(server ? 15 : 0);
  const about = CONNECTIONS[kind];
  const via = agent || undefined;
  const create = useMutation({
    mutationFn: (fingerprint?: string) => api<Connection>('POST', `/tenants/${tenantId}/connections`, { kind, address, user: about.user ? user : '', secret, fingerprint, agent: via, every }),
    onSuccess: () => {
      onDone();
      onClose();
    },
  });
  const check = useMutation({
    mutationFn: () => api<{ trusted: boolean; fingerprint: string }>('POST', `/tenants/${tenantId}/connections/check`, { kind, address, agent: via }),
    onSuccess: (r) => r.trusted && create.mutate(undefined),
  });
  const pending = check.isPending || create.isPending;
  const unknown = check.data && !check.data.trusted ? check.data.fingerprint : undefined;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (unknown) create.mutate(unknown);
    else check.mutate();
  };
  return (
    <Dialog title="Neue Anbindung" onClose={onClose}>
      <form className="space-y-4" onSubmit={submit} autoComplete="off">
        <Field label="Womit verbinden?">
          <select
            className="field"
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as ConnectionKind);
              check.reset();
            }}
          >
            {CONNECTION_KINDS.map((k) => (
              <option key={k} value={k}>
                {CONNECTIONS[k].label}
              </option>
            ))}
          </select>
        </Field>
        <p className="text-sm text-soft">{about.help}</p>
        {agents.length > 0 && (
          <AgentSelect
            label="Wer ruft ab?"
            agents={agents}
            value={agent}
            own="InfraDesk selbst"
            onChange={(id) => {
              setAgent(id);
              check.reset();
            }}
          />
        )}
        <Field label="Adresse">
          <input
            required
            maxLength={300}
            className="field"
            placeholder={`10.0.1.5 (Port ${about.port}, sonst dahinter schreiben)`}
            value={address}
            onChange={(e) => {
              setAddress(e.target.value);
              check.reset();
            }}
          />
        </Field>
        {about.user && (
          <Field label={about.user}>
            <input required maxLength={500} className="field" value={user} onChange={(e) => setUser(e.target.value)} />
          </Field>
        )}
        <Field label={about.secret}>
          <input required type="password" autoComplete="new-password" maxLength={500} className="field" value={secret} onChange={(e) => setSecret(e.target.value)} />
        </Field>
        <Field label="Automatisch abrufen">
          <select className="field" value={every} onChange={(e) => setEvery(Number(e.target.value))}>
            {everyOptions}
          </select>
        </Field>
        {unknown && (
          <div className="rounded-lg bg-warn/10 p-3 text-sm" role="status">
            <p className="font-medium">Das Gerät hat ein selbst ausgestelltes Zertifikat.</p>
            <p className="mt-1">Das ist bei solchen Geräten üblich. Vergleiche den SHA-256-Fingerabdruck mit dem am Gerät, dann weißt du, dass niemand dazwischensitzt. InfraDesk verbindet sich danach nur noch mit genau diesem.</p>
            <code className="mt-2 block text-[13px] break-all">{unknown}</code>
          </div>
        )}
        <Problem error={check.error ?? create.error} />
        <p className="text-sm text-soft">Der Zugang wird verschlüsselt gespeichert und nie wieder angezeigt. InfraDesk liest nur.</p>
        <div className="flex justify-end">
          <Button type="submit" variant="solid" disabled={pending}>
            {pending ? 'Wird verbunden' : unknown ? 'Stimmt, verbinden' : 'Verbinden'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function DockerDialog({ onClose }: { onClose: () => void }) {
  const doc = useStore((s) => s.doc);
  const [text, setText] = useState('');
  const [place, setPlace] = useState('');
  const hosts = doc.devices.filter(isHost);
  const found = text.trim() ? parseDocker(text) : undefined;
  const [deviceId = '', parentId] = place.split('/');
  const list = Array.isArray(found) ? found : undefined;
  const lines = useMemo(() => (list && deviceId ? applyDocker(structuredClone(doc), deviceId, parentId, list) : undefined), [doc, text, place]);
  return (
    <Dialog title="Container aus Docker" onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!list) return;
          update((d) => void applyDocker(d, deviceId, parentId, list));
          say('Container eingetragen.');
          onClose();
        }}
      >
        <p className="text-sm text-soft">Führe diesen Befehl auf dem Server aus und füge die Ausgabe ein. So muss Docker nicht im Netz erreichbar sein.</p>
        <code className="block rounded-lg bg-sunk p-3 text-sm select-all">{DOCKER_COMMAND}</code>
        <Field label="Wo läuft Docker?">
          <select required className="field" value={place} onChange={(e) => setPlace(e.target.value)}>
            <option value="" disabled>
              Bitte wählen
            </option>
            {hosts.map((d) => (
              <optgroup key={d.id} label={d.name}>
                <option value={d.id}>{d.name} direkt</option>
                {doc.services
                  .filter((s) => s.deviceId === d.id && !s.parentId && (s.kind === 'vm' || s.kind === 'container'))
                  .map((s) => (
                    <option key={s.id} value={`${d.id}/${s.id}`}>
                      {s.name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </Field>
        <Field label="Ausgabe">
          <textarea required rows={6} className="field font-mono text-[13px]" value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        {typeof found === 'string' && <Problem error={new Error(found)} />}
        {lines && <Lines lines={lines} />}
        <div className="flex justify-end">
          <Button type="submit" variant="solid" disabled={!lines?.length}>
            Eintragen
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function Lines({ lines }: { lines: string[] }) {
  if (!lines.length) return <p className="text-sm text-[#0f7a42] dark:text-[#4fd18b]">Der Plan stimmt.</p>;
  return (
    <ul className="max-h-60 space-y-0.5 overflow-y-auto text-sm">
      {lines.map((l) => (
        <li key={l}>{l}</li>
      ))}
    </ul>
  );
}

function MachineRow({ machine: m, device, lines, all, onAdopt }: { machine: FoundMachine; device?: Device; lines: string[]; all: FoundMachine[]; onAdopt: (f: Finding) => void }) {
  const doc = useStore((s) => s.doc);
  const readOnly = useStore((s) => s.readOnly);
  const gone = device && m.category === 'server' && m.online ? goneServices(doc, device, all) : [];
  return (
    <li className="flex flex-wrap items-start gap-x-6 gap-y-2 border-t border-line py-3">
      <div className="w-60 min-w-0 text-sm">
        <div className="font-medium break-words">{m.name}</div>
        <div className="text-soft">{[m.model ?? CATEGORY_LABEL[m.category], m.ip].filter(Boolean).join(', ')}</div>
        {!m.online && <div className="text-bad">nicht verbunden</div>}
        {device ? (
          <button type="button" className="text-left underline underline-offset-4" onClick={() => showDevice(device.id)}>
            {deviceLabel(doc, device)}
          </button>
        ) : (
          <div className="font-medium text-warn">nicht im Plan</div>
        )}
      </div>
      <div className="min-w-60 flex-1">
        {device ? <Lines lines={lines} /> : m.services.length > 0 && <p className="text-sm text-soft">{m.services.length} VMs und Container kommen dazu, sobald der Server im Plan steht.</p>}
        {gone.length > 0 && <p className="mt-1 text-sm text-warn">Im Plan, aber dort nicht mehr vorhanden: {gone.map((s) => s.name).join(', ')}</p>}
      </div>
      {!readOnly && !device && <Button onClick={() => onAdopt({ name: m.name, ip: m.ip, mac: m.mac, serial: m.serial, firmware: m.firmware, ports: [], typeId: typeOf(m) })}>In den Plan</Button>}
      {!readOnly && device && lines.length > 0 && (
        <Button
          aria-label={`Änderungen an ${device.name} übernehmen`}
          onClick={() => {
            update((d) => void applyMachine(d, device.id, m, all));
            say(`${device.name} ist auf dem neuesten Stand.`);
          }}
        >
          Übernehmen
        </Button>
      )}
    </li>
  );
}

function TunnelRow({ tunnel: f, device }: { tunnel: FoundTunnel; device?: Device }) {
  const doc = useStore((s) => s.doc);
  const readOnly = useStore((s) => s.readOnly);
  const [site, setSite] = useState('');
  const known = device && tunnelOf(doc, device, f);
  const sites = device ? siteList(doc).filter((s) => s.id !== siteOfDevice(doc, device)) : [];
  return (
    <li className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-line py-2 text-sm">
      <div className="w-60 min-w-0">
        <div className="font-medium break-words">{f.name}</div>
        <div className="text-soft">{f.remote}</div>
      </div>
      <div className="min-w-60 flex-1">
        <span className={f.up ? 'text-[#0f7a42] dark:text-[#4fd18b]' : f.up === false ? 'text-bad' : 'text-soft'}>{f.up === undefined ? 'gerade kein Verkehr' : f.up ? 'verbunden' : 'getrennt'}</span>
        {known && `, im Plan „${tunnelName(doc, known)}“ ${STATUS_LABEL[known.status]}`}
      </div>
      {!readOnly && known && tunnelDiffers(known, f) && <Button onClick={() => update((d) => applyTunnel(d, known.id, f))}>Zustand übernehmen</Button>}
      {!readOnly && device && !known && sites.length > 0 && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const problem = addFoundTunnel(structuredClone(doc), device.id, site, f);
            if (problem) return void useStore.getState().say(problem);
            update((d) => void addFoundTunnel(d, device.id, site, f));
          }}
        >
          <select required aria-label={`Standort, zu dem ${f.name} führt`} className="field" value={site} onChange={(e) => setSite(e.target.value)}>
            <option value="" disabled>
              Führt zu …
            </option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <Button type="submit">In den Plan</Button>
        </form>
      )}
    </li>
  );
}

function SiteChoice({ choices, pending, onChoose }: { choices: string[]; pending: boolean; onChoose: (sites: string[]) => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  return (
    <form
      className="mt-3 space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        onChoose(picked);
      }}
    >
      {choices.map((name) => (
        <label key={name} className="flex min-h-8 items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-ink" checked={picked.includes(name)} onChange={(e) => setPicked(e.target.checked ? [...picked, name] : picked.filter((x) => x !== name))} />
          {name}
        </label>
      ))}
      <Button type="submit" disabled={!picked.length || pending}>
        Diese Standorte
      </Button>
    </form>
  );
}

function ConnectionCard({ connection: c, onAdopt, reload }: { connection: Connection; onAdopt: (f: Finding) => void; reload: () => void }) {
  const doc = useStore((s) => s.doc);
  const admin = useStore((s) => s.admin);
  const base = `/tenants/${useSync((s) => s.tenantId)}/connections/${c.id}`;
  const fetch = useMutation({ mutationFn: () => api('POST', `${base}/fetch`), onSettled: reload });
  const choose = useMutation({ mutationFn: (sites: string[]) => api('PUT', `${base}/sites`, { sites }), onSettled: reload });
  const remove = useMutation({ mutationFn: () => api('DELETE', base), onSettled: reload });
  const setEvery = useMutation({ mutationFn: (every: number) => api('PUT', base, { every }), onSettled: reload });
  const agent = useAgents().find((a) => a.id === c.agentId);
  const [sure, setSure] = useState(false);
  const machines = c.found?.machines ?? [];
  const rows = useMemo(() => {
    // Nur zum Vergleichen, der Plan selbst bleibt, wie er ist
    const copy = structuredClone(doc);
    return machines.map((machine) => {
      const device = deviceOf(doc, machine);
      return { machine, device, lines: device ? applyMachine(copy, device.id, machine, machines) : [] };
    });
  }, [doc, c.found]);
  const error = fetch.error ?? choose.error ?? setEvery.error ?? remove.error;
  const label = CONNECTIONS[c.kind].label;
  const pending = fetch.isPending || choose.isPending;
  return (
    <section aria-label={`${label} ${c.host}`} className="mb-5 rounded-2xl border border-line p-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">
            {label}, {c.host}
          </h2>
          <p className="text-sm text-soft">
            {[c.fetchedAt ? `Stand ${when.format(new Date(c.fetchedAt))}` : 'Noch nichts abgerufen', c.sites?.join(', '), agent && `über ${agent.name}`, !admin && c.every > 0 && EVERY_LABEL[c.every]?.toLowerCase()].filter(Boolean).join(', ')}
          </p>
        </div>
        {admin && (
          <div className="flex flex-wrap gap-1">
            <select aria-label={`${label} ${c.host} automatisch abrufen`} className="min-h-9 rounded-lg border border-line bg-panel px-2 text-sm" value={setEvery.isPending ? setEvery.variables : c.every} onChange={(e) => setEvery.mutate(Number(e.target.value))}>
              {everyOptions}
            </select>
            <Button icon={<RefreshCw size={16} />} disabled={pending} onClick={() => fetch.mutate()}>
              {pending ? 'Wird abgerufen' : 'Abrufen'}
            </Button>
            <Button variant={sure ? 'danger' : 'ghost'} icon={<Trash2 size={16} />} disabled={remove.isPending} onBlur={() => setSure(false)} onClick={() => (sure ? remove.mutate() : setSure(true))}>
              {sure ? 'Wirklich entfernen?' : 'Entfernen'}
            </Button>
          </div>
        )}
      </header>
      {(error || c.error) && (
        <p role="alert" className="mt-3 text-sm text-bad">
          {error?.message ?? c.error}
        </p>
      )}
      {admin && c.choices && <SiteChoice choices={c.choices} pending={pending} onChoose={(sites) => choose.mutate(sites)} />}
      {rows.length > 0 && (
        <ul className="mt-3">
          {rows.map((r) => (
            <MachineRow key={r.machine.key} {...r} all={machines} onAdopt={onAdopt} />
          ))}
        </ul>
      )}
      {!!c.found?.tunnels.length && (
        <>
          <h3 className="mt-3 mb-1 font-semibold">Tunnel</h3>
          <ul>
            {c.found.tunnels.map((t, i) => (
              <TunnelRow key={`${t.type} ${t.name} ${i}`} tunnel={t} device={rows.find((r) => r.machine.key === t.machine)?.device} />
            ))}
          </ul>
        </>
      )}
      {c.found?.notes.map((n) => (
        <p key={n} className="mt-2 text-sm text-soft">
          {n}
        </p>
      ))}
    </section>
  );
}

export function ConnectionsTab() {
  const tenantId = useSync((s) => s.tenantId);
  const admin = useStore((s) => s.admin);
  const readOnly = useStore((s) => s.readOnly);
  const client = useQueryClient();
  const key = ['connections', tenantId];
  const { data } = useQuery({ queryKey: key, refetchInterval: 30_000, queryFn: () => api<{ ready: boolean; connections: Connection[] }>('GET', `/tenants/${tenantId}/connections`) });
  const [dialog, setDialog] = useState<'add' | 'docker'>();
  const [adopt, setAdopt] = useState<Finding>();
  const reload = () => {
    void client.invalidateQueries({ queryKey: key });
    void client.invalidateQueries({ queryKey: ['alerts', tenantId] });
  };
  if (!data) return null;
  return (
    <>
      <AgentsSection />
      <div className="mb-5 flex flex-wrap items-center gap-2">
        {admin && data.ready && (
          <Button variant="solid" icon={<Plus size={16} />} onClick={() => setDialog('add')}>
            Neue Anbindung
          </Button>
        )}
        {!readOnly && (
          <Button icon={<Container size={16} />} onClick={() => setDialog('docker')}>
            Container aus Docker
          </Button>
        )}
        {!data.ready && <p className="text-sm text-soft">Für Anbindungen muss auf dem Server zuerst INFRADESK_SECRET gesetzt sein, siehe Anleitung.</p>}
        {!admin && <p className="text-sm text-soft">Anbindungen richtet ein Administrator ein.</p>}
      </div>
      {data.connections.map((c) => (
        <ConnectionCard key={c.id} connection={c} onAdopt={setAdopt} reload={reload} />
      ))}
      {!data.connections.length && (
        <p className="py-8 text-center text-soft">Noch keine Anbindung für diesen Kunden. Richte nur ein, was es bei ihm gibt. Der Plan ändert sich erst, wenn du einen Fund übernimmst.</p>
      )}
      {dialog === 'add' && <AddDialog onClose={() => setDialog(undefined)} onDone={reload} />}
      {dialog === 'docker' && <DockerDialog onClose={() => setDialog(undefined)} />}
      {adopt && <AdoptDialog host={adopt} onClose={() => setAdopt(undefined)} />}
    </>
  );
}
