import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Radar } from 'lucide-react';
import { useState } from 'react';
import {
  CATEGORY_LABEL, DEVICE_TYPES, deviceLabel, deviceType, firstFree, freeAt, guessType, isRandomMac, matchHosts, nextName, portNames, roomOf, silentDevices, uid,
  type Device, type Doc, type FoundHost, type HostState, type Match,
} from '@infradesk/model';
import { api } from '../api';
import { locked, showDevice, useStore } from '../model/store';
import { useSync } from '../model/sync';
import { Button, Dialog, Field } from '../ui/kit';
import { AgentSelect, useAgents } from './agents';
import { Table, TD, TR } from './tables';

interface ScanState {
  /** Läuft auf einem Server und sucht deshalb über ein Programm beim Kunden */
  server: boolean;
  running?: { network: string; done: number; total: number };
  last: { network: string; at: string; error: string | null } | null;
  networks: string[];
  hosts: FoundHost[];
}

const when = new Intl.DateTimeFormat('de-AT', { dateStyle: 'medium', timeStyle: 'short' });
const LABEL: Record<HostState, { text: string; tone: string }> = {
  new: { text: 'nicht im Plan', tone: 'text-warn' },
  moved: { text: 'andere IP-Adresse als im Plan', tone: 'text-warn' },
  conflict: { text: 'anderes Gerät als im Plan', tone: 'text-bad' },
  'no-mac': { text: 'im Plan, MAC-Adresse fehlt', tone: 'text-soft' },
  known: { text: 'im Plan', tone: 'text-[#0f7a42] dark:text-[#4fd18b]' },
};
const ORDER: HostState[] = ['conflict', 'new', 'moved', 'no-mac', 'known'];

/** Ein Fund aus dem Scan oder aus einer Anbindung */
export interface Finding extends Pick<Device, 'mac' | 'serial' | 'firmware'> {
  ip?: string;
  name?: string;
  ports: number[];
  typeId?: string;
}

const setDevice = (id: string, host: Finding) =>
  useStore.getState().update((d) => {
    const x = d.devices.find((y) => y.id === id)!;
    for (const key of ['ip', 'mac', 'serial', 'firmware'] as const) if (host[key]) x[key] = host[key];
  });

const SKIP = ['blank', 'cable-guide', 'patch', 'outlet', 'pdu'];

/** Nimmt ein gefundenes Gerät in den Plan auf oder ordnet es einem vorhandenen zu. */
export function AdoptDialog({ host, onClose }: { host: Finding; onClose: () => void }) {
  const doc = useStore((s) => s.doc);
  const { update, say } = useStore.getState();
  const guess = host.typeId ?? guessType(host.ports);
  const [mode, setMode] = useState('new');
  const [typeId, setType] = useState(guess);
  const [name, setName] = useState(host.name?.split('.')[0] || nextName(doc, guess));
  const type = deviceType(typeId);
  const places = doc.items.filter((i) => (type.units ? i.rack && firstFree(doc, i.id, type.units) !== undefined : ['desk', 'printer', 'ap', 'tv', 'cabinet', 'table', 'gateway'].includes(i.kind)));
  const [place, setPlace] = useState('');
  const itemId = places.some((p) => p.id === place) ? place : '';
  const known = doc.devices.filter((d) => !SKIP.includes(deviceType(d.typeId).category)).sort((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true }));
  const placeName = (d: Doc, id: string) => {
    const i = d.items.find((x) => x.id === id)!;
    const who = d.people.find((p) => p.id === i.personId)?.name;
    return [who ? `${i.name} (${who})` : i.name, roomOf(d, i)?.name].filter(Boolean).join(', ');
  };
  const save = () => {
    if (mode !== 'new') setDevice(mode, host);
    else {
      const unit = type.units ? firstFree(doc, itemId, type.units) : undefined;
      if (unit !== undefined && !freeAt(doc, itemId, unit, type.units)) return;
      const device: Device = { id: uid('d'), typeId, name: name.trim(), itemId, unit, ip: host.ip, mac: host.mac, serial: host.serial, firmware: host.firmware };
      update((d) => void d.devices.push(device));
    }
    onClose();
    if (!locked()) say('Im Plan eingetragen.');
  };
  return (
    <Dialog title={`${host.name ?? host.ip} in den Plan`} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <p className="text-sm text-soft">{[host.ip, host.mac, host.ports.length > 0 && portNames(host.ports)].filter(Boolean).join(', ')}</p>
        <Field label="Welches Gerät ist das?">
          <select className="field" value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="new">Neues Gerät anlegen</option>
            <optgroup label="Steht schon im Plan">
              {known.map((d) => (
                <option key={d.id} value={d.id}>
                  {deviceLabel(doc, d)}
                  {d.ip ? `, ${d.ip}` : ''}
                </option>
              ))}
            </optgroup>
          </select>
        </Field>
        {mode === 'new' && (
          <>
            <div className="grid grid-cols-2 gap-2.5">
              <Field label="Art">
                <select className="field" value={typeId} onChange={(e) => setType(e.target.value)}>
                  {DEVICE_TYPES.filter((t) => !SKIP.includes(t.category)).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.vendor === 'Standard' ? t.model : `${t.vendor} ${t.model} (${CATEGORY_LABEL[t.category]})`}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Name">
                <input required maxLength={200} className="field" value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
            </div>
            <Field label="Wo steht es?">
              <select required className="field" value={itemId} onChange={(e) => setPlace(e.target.value)}>
                <option value="" disabled>
                  {places.length ? 'Bitte wählen' : type.units ? 'Kein Schrank mit freiem Platz' : 'Kein passendes Möbel im Plan'}
                </option>
                {places.map((p) => (
                  <option key={p.id} value={p.id}>
                    {placeName(doc, p.id)}
                  </option>
                ))}
              </select>
            </Field>
          </>
        )}
        <div className="flex justify-end">
          <Button type="submit" variant="solid" disabled={mode === 'new' && (!itemId || !name.trim())}>
            Eintragen
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function Action({ match, onAdopt }: { match: Match; onAdopt: () => void }) {
  const { host, state, device } = match;
  if (state === 'moved') return <Button onClick={() => setDevice(device!.id, host)}>IP-Adresse übernehmen</Button>;
  if (state === 'no-mac') return <Button onClick={() => setDevice(device!.id, host)}>MAC-Adresse übernehmen</Button>;
  if (state === 'known') return null;
  return <Button onClick={onAdopt}>In den Plan</Button>;
}

export function NetworkTab() {
  const doc = useStore((s) => s.doc);
  const tenantId = useSync((s) => s.tenantId);
  const client = useQueryClient();
  const key = ['scan', tenantId];
  const { data } = useQuery({
    queryKey: key,
    queryFn: () => api<ScanState>('GET', `/tenants/${tenantId}/scan`),
    refetchInterval: (q) => (q.state.data?.running ? 1000 : false),
  });
  const agents = useAgents();
  const [picked, setPicked] = useState('');
  const [typed, setTyped] = useState<string>();
  const [adopt, setAdopt] = useState<FoundHost>();
  const [ignored, setIgnored] = useState(false);
  const reload = () => client.invalidateQueries({ queryKey: key });
  const start = useMutation({ mutationFn: (network: string) => api('POST', `/tenants/${tenantId}/scan`, { network, agent: agent?.id }), onSettled: reload });
  const stop = useMutation({ mutationFn: () => api('POST', `/tenants/${tenantId}/scan/stop`) });
  const ignore = useMutation({ mutationFn: (h: FoundHost) => api('POST', `/tenants/${tenantId}/scan/ignore`, { key: h.key, ignored: !h.ignored }), onSettled: reload });
  const admin = useStore((s) => s.admin);
  const readOnly = useStore((s) => s.readOnly);
  if (!data) return null;
  const { running, last } = data;
  const agent = agents.find((a) => a.id === picked) ?? agents.find((a) => a.online);
  const networks = data.server ? (agent?.networks ?? []) : data.networks;
  const network = typed ?? last?.network ?? '';
  const matches = matchHosts(doc, data.hosts)
    .filter((m) => m.host.ignored === ignored)
    .sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.host.ip.localeCompare(b.host.ip, 'de', { numeric: true }));
  const silent = last && !last.error ? silentDevices(doc, last.network, data.hosts.filter((h) => h.current)) : [];
  const hidden = data.hosts.filter((h) => h.ignored).length;
  return (
    <>
      {data.server && !agent ? (
        <div className="mb-6 flex flex-wrap items-center gap-3 rounded-xl bg-sunk p-4">
          <p className="min-w-60 flex-1 text-sm">{agents.length ? 'Das Programm beim Kunden ist gerade nicht verbunden. Bis dahin geht kein Scan.' : 'Für den Scan muss im Netz des Kunden das kleine Programm von InfraDesk laufen.'}</p>
          <Button onClick={() => useStore.setState({ devicesTab: 'connections' })}>{agents.length ? 'Programme ansehen' : 'Programm einrichten'}</Button>
        </div>
      ) : admin ? (
        <form
          className="mb-6 flex flex-wrap items-end gap-3 rounded-xl bg-sunk p-4"
          onSubmit={(e) => {
            e.preventDefault();
            start.mutate(network);
          }}
        >
          {data.server && !running && <AgentSelect label="Von wo?" agents={agents} value={agent?.id ?? ''} onChange={setPicked} />}
          <Field label="Netz">
            <input required list="networks" className="field w-56" placeholder="192.168.1.0/24" value={running?.network ?? network} disabled={!!running} onChange={(e) => setTyped(e.target.value)} />
          </Field>
          <datalist id="networks">
            {networks.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
          {running ? (
            <>
              <Button disabled={stop.isPending} onClick={() => stop.mutate()}>
                Beenden
              </Button>
              <div className="min-w-48 flex-1 text-sm">
                <progress className="block h-2 w-full accent-ink" value={running.done} max={running.total} aria-label="Fortschritt" />
                <span className="text-soft">{running.done < running.total ? `${running.done} von ${running.total} Adressen` : 'Namen und Dienste werden abgefragt'}</span>
              </div>
            </>
          ) : (
            <>
              <Button type="submit" variant="solid" icon={<Radar size={16} />} disabled={start.isPending || !network.trim()}>
                Scannen
              </Button>
              <p className="min-w-60 flex-1 text-sm text-soft">{data.server ? 'Das Programm' : 'Dieser Computer'} muss in dem Netz stehen oder es über VPN erreichen. Scanne nur Netze, für die du zuständig bist.</p>
            </>
          )}
          {start.error && (
            <p role="alert" className="w-full text-sm text-bad">
              {start.error.message}
            </p>
          )}
        </form>
      ) : (
        <p className="mb-4 text-soft">Einen Scan startet ein Administrator.</p>
      )}
      {last && (
        <p className="mb-3 text-sm text-soft">
          Zuletzt {when.format(new Date(last.at))}, {last.network}. {last.error}
        </p>
      )}
      {matches.length > 0 && (
        <Table head={['Adresse', 'Name im Netz', 'Offen', 'Im Plan', '']}>
          {matches.map((m) => (
            <tr key={m.host.key} className={TR}>
              <td className={`${TD} tabular-nums`}>
                <div className="font-medium">{m.host.ip}</div>
                <div className="text-soft">{m.host.mac}</div>
                {m.host.mac && isRandomMac(m.host.mac) && <div className="text-soft">wechselnde Adresse, meist Handy oder VM</div>}
              </td>
              <td className={`${TD} break-all`}>
                {m.host.name}
                {!m.host.current && <div className="text-soft">zuletzt {when.format(new Date(m.host.lastSeen))}</div>}
              </td>
              <td className={TD}>{portNames(m.host.ports)}</td>
              <td className={TD}>
                <div className={`font-medium ${LABEL[m.state].tone}`}>{LABEL[m.state].text}</div>
                {m.device && (
                  <button type="button" className="text-left underline underline-offset-4" onClick={() => (m.service ? useStore.setState({ serviceId: m.service.id }) : showDevice(m.device!.id))}>
                    {m.service?.name ?? deviceLabel(doc, m.device)}
                  </button>
                )}
              </td>
              <td className={`${TD} whitespace-nowrap`}>
                <div className="flex justify-end gap-1">
                  {!ignored && !readOnly && <Action match={m} onAdopt={() => setAdopt(m.host)} />}
                  {!readOnly && (ignored || m.state === 'new') && (
                    <Button variant="ghost" onClick={() => ignore.mutate(m.host)}>
                      {ignored ? 'Wieder zeigen' : 'Ignorieren'}
                    </Button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </Table>
      )}
      {!matches.length && <p className="py-8 text-center text-soft">{last ? 'Nichts gefunden.' : 'Noch kein Scan. Der Plan ändert sich dadurch nicht, du entscheidest bei jedem Fund selbst.'}</p>}
      {(hidden > 0 || ignored) && (
        <Button variant="ghost" className="mt-3" onClick={() => setIgnored(!ignored)}>
          {ignored ? 'Zurück zu den Funden' : `${hidden} ignorierte zeigen`}
        </Button>
      )}
      {silent.length > 0 && !ignored && (
        <section className="mt-8">
          <h2 className="mb-1 text-lg font-semibold">Im Plan, aber nicht gefunden</h2>
          <p className="mb-2 text-sm text-soft">Ausgeschaltet, unter anderer Adresse oder nicht mehr da.</p>
          <ul className="flex flex-wrap gap-2">
            {silent.map((d) => (
              <li key={d.id}>
                <Button onClick={() => showDevice(d.id)}>
                  {deviceLabel(doc, d)}, {d.ip}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {adopt && <AdoptDialog host={adopt} onClose={() => setAdopt(undefined)} />}
    </>
  );
}
