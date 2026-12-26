import { useMutation } from '@tanstack/react-query';
import { MapPin, Plus, Trash2, X, Zap } from 'lucide-react';
import { useState } from 'react';
import {
  LINK_STATUS, MAIN, STATUS_LABEL, TUNNEL_LABEL, TUNNEL_TYPES, gatewaysOf, networkConflicts, otherEnd, parseNetwork, siteById, siteImpact, siteList, sitePlan, tunnelEnd, tunnelName,
  tunnelProblem, tunnelsAt, uplinkName, type Device, type LinkStatus, type Site, type Tunnel, type Uplink,
} from '@infradesk/model';
import { locked, removeSelection, useStore, type Selection } from '../model/store';
import { Files } from '../panels/files';
import { LinkButton, Row, Section, Shell } from '../panels/Inspector';
import { Button, Field, IconButton } from '../ui/kit';
import { addGateway, addTunnel, addUplink, changeSite, openPlan } from './actions';
import { findAddress } from './geo';
import { STATUS_COLOR } from './shapes';

const pick = (type: Selection['type'], id: string) => useStore.getState().select({ type, id });
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const endGesture = () => useStore.getState().endGesture();

const Entry = ({ title, info, status, onClick }: { title: string; info?: string; status?: LinkStatus; onClick: () => void }) => (
  <button type="button" onClick={onClick} className="mb-1 flex min-h-10 w-full items-center gap-2.5 rounded-lg bg-sunk px-3 py-1.5 text-left text-sm hover:ring-2 hover:ring-ink">
    {status && <span className="size-2.5 shrink-0 rounded-full" style={{ background: STATUS_COLOR[status] }} />}
    <span className="min-w-0">
      <span className="block font-medium break-words">{title}</span>
      {info && <span className="block text-soft">{info}</span>}
    </span>
  </button>
);

/** Folgen für andere Standorte, für Gerät, Tunnel und Leitung gleich */
export function SiteOutage({ id }: { id: string }) {
  const doc = useStore((s) => s.doc);
  const outageId = useStore((s) => s.outageId);
  if (outageId !== id) return null;
  const { cut, internet, tunnels } = siteImpact(doc, id);
  const names = (ids: Set<string>) => siteList(doc).filter((s) => ids.has(s.id)).map((s) => s.name).join(', ');
  const main = siteList(doc)[0]!;
  return (
    <div className="mx-4 mb-3 space-y-1 rounded-lg bg-bad/10 p-3 text-sm" role="status">
      {cut.size > 0 && (
        <p>
          <b>Ohne Verbindung zu {main.name}:</b> {names(cut)}
        </p>
      )}
      {internet.size > 0 && (
        <p>
          <b>Ohne Internet:</b> {names(internet)}
        </p>
      )}
      {tunnels.size > 0 && <p>{tunnels.size === 1 ? 'Ein Tunnel fällt' : `${tunnels.size} Tunnel fallen`} weg.</p>}
      {!cut.size && !internet.size && <p className="font-semibold">Alle Standorte bleiben verbunden.</p>}
      {useStore.getState().view !== 'sites' && (cut.size > 0 || tunnels.size > 0) && (
        <button type="button" className="font-semibold underline underline-offset-4" onClick={() => useStore.setState({ view: 'sites' })}>
          Bei den Standorten ansehen
        </button>
      )}
    </div>
  );
}

function OutageButton({ id }: { id: string }) {
  const outageId = useStore((s) => s.outageId);
  return (
    <Button variant="ghost" icon={<Zap size={16} />} aria-pressed={outageId === id} onClick={() => useStore.setState({ outageId: outageId === id ? undefined : id, traced: undefined })}>
      {outageId === id ? 'Ausfall beenden' : 'Ausfall durchspielen'}
    </Button>
  );
}

function Networks({ site }: { site: Site }) {
  const doc = useStore((s) => s.doc);
  const [text, setText] = useState('');
  const conflicts = networkConflicts(doc).filter((c) => c.a.id === site.id || c.b.id === site.id);
  return (
    <Section title="IP-Bereiche">
      <ul className="mb-1.5 flex flex-wrap gap-1.5">
        {site.networks.map((n, i) => (
          <li key={`${n}-${i}`} className="flex items-center rounded-lg bg-sunk pl-2.5 text-sm">
            {n}
            <IconButton label={`${n} entfernen`} className="size-8" onClick={() => changeSite(site.id, { networks: site.networks.filter((_, j) => j !== i) })}>
              <X size={14} />
            </IconButton>
          </li>
        ))}
      </ul>
      <form
        className="flex gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          const n = text.trim();
          if (!parseNetwork(n)) return useStore.getState().say('Gib das Netz so an: 192.168.1.0/24');
          if (!site.networks.includes(n)) changeSite(site.id, { networks: [...site.networks, n] });
          setText('');
        }}
      >
        <input className="field" aria-label="Neuer IP-Bereich" placeholder="192.168.1.0/24" value={text} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" disabled={!text.trim()}>
          Eintragen
        </Button>
      </form>
      {conflicts.map((c, i) => {
        const other = c.a.id === site.id ? c.b : c.a;
        return (
          <p key={i} role="alert" className="mt-2 rounded-lg bg-bad/10 p-2.5 text-sm">
            <b>
              {other.name} nutzt {c.networks[0] === c.networks[1] ? 'denselben Bereich' : `einen überschneidenden Bereich (${c.networks[c.a.id === site.id ? 1 : 0]})`}.
            </b>{' '}
            Durch den Tunnel ist dann nicht klar, wohin die Daten sollen. Gib einem der Standorte einen anderen Bereich.
          </p>
        );
      })}
    </Section>
  );
}

function Place({ site }: { site: Site }) {
  const { say } = useStore.getState();
  const [address, setAddress] = useState(site.address ?? '');
  const save = () => address.trim() !== (site.address ?? '') && changeSite(site.id, { address: address.trim() || undefined });
  const find = useMutation({
    mutationFn: () => findAddress(address.trim()),
    onSuccess: (hit) => {
      if (!hit) return say('Diese Adresse kennt OpenStreetMap nicht. Zieh den Standort von Hand auf die Karte.');
      changeSite(site.id, { address: address.trim(), ...hit });
      if (!locked()) useStore.getState().showSites('map', site.id);
    },
    onError: () => say('Die Adresssuche ist nicht erreichbar. Dafür braucht InfraDesk Internet.'),
  });
  return (
    <Section title="Adresse">
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (address.trim() && !find.isPending) find.mutate();
        }}
      >
        <input className="field" aria-label="Adresse" placeholder="Straße, PLZ Ort" maxLength={200} value={address} onChange={(e) => setAddress(e.target.value)} onBlur={save} />
        <Button type="submit" className="w-full" icon={<MapPin size={16} />} disabled={!address.trim() || find.isPending}>
          {find.isPending ? 'Wird gesucht' : 'Auf der Karte finden'}
        </Button>
        <p className="text-[13px] text-soft">Beim Suchen geht die Adresse an OpenStreetMap.</p>
      </form>
      {site.lat !== undefined && (
        <Button className="mt-2 w-full" onClick={() => useStore.getState().showSites('map', site.id)}>
          Auf der Karte zeigen
        </Button>
      )}
      {site.lat !== undefined && (
        <div className="mt-3" onPointerUp={endGesture} onKeyUp={endGesture}>
          <Field label={`Gebäude drehen: ${site.turn ?? 0}°`}>
            <input type="range" min={-180} max={180} step={1} className="w-full accent-ink" value={site.turn ?? 0} onChange={(e) => changeSite(site.id, { turn: Number(e.target.value) || undefined }, 'turn')} />
          </Field>
          <p className="text-[13px] text-soft">Aus der Nähe liegt der Grundriss in echter Größe auf der Karte. Der ausgewählte Standort lässt sich dort verschieben.</p>
        </div>
      )}
    </Section>
  );
}

export function SitePanel({ site }: { site: Site }) {
  const doc = useStore((s) => s.doc);
  const plan = sitePlan(doc, site.id);
  const gateways = gatewaysOf(doc, site.id);
  const lines = doc.uplinks.filter((u) => u.siteId === site.id);
  const tunnels = tunnelsAt(doc, site.id);
  const joined = new Set(tunnels.map((t) => otherEnd(doc, t, site.id)?.siteId));
  const others = siteList(doc).filter((s) => s.id !== site.id);
  return (
    <Shell
      kicker="Standort"
      title={site.name}
      onRename={(name) => changeSite(site.id, { name }, 'name')}
      footer={
        site.id !== MAIN && (
          <Button variant="danger" icon={<Trash2 size={16} />} onClick={() => removeSelection({ type: 'site', id: site.id })}>
            Standort samt Plan löschen
          </Button>
        )
      }
    >
      <div className="px-4 pb-4">
        <Button variant="solid" className="w-full" onClick={() => openPlan(site.id)}>
          Raumplan öffnen
        </Button>
        <p className="mt-2 text-sm text-soft">
          {[count(plan.rooms.length, 'Raum', 'Räume'), count(plan.items.filter((i) => i.rack).length, 'Schrank', 'Schränke'), count(plan.items.filter((i) => i.kind === 'desk').length, 'Arbeitsplatz', 'Arbeitsplätze')].join(', ')}
        </p>
      </div>
      <Section title="Firewalls und Router">
        {gateways.map((d) => (
          <Entry key={d.id} title={d.name} info={d.ip} onClick={() => pick('device', d.id)} />
        ))}
        <div className="flex flex-wrap gap-1.5">
          <Button icon={<Plus size={15} />} onClick={() => addGateway(site.id, 'firewall-desk')}>
            Firewall
          </Button>
          <Button icon={<Plus size={15} />} onClick={() => addGateway(site.id, 'router-desk')}>
            Router
          </Button>
        </div>
        {!gateways.length && <p className="mt-2 text-sm text-soft">Geräte für den Schrank ziehst du dort aus der Bibliothek hinein.</p>}
      </Section>
      <Section
        title="Tunnel"
        action={
          others.length > 0 && (
            <select aria-label="Tunnel anlegen" className="min-h-8 max-w-44 rounded-lg border border-line bg-panel px-2 text-sm font-medium" value="" onChange={(e) => addTunnel(site.id, e.target.value)}>
              <option value="" disabled>
                Tunnel zu …
              </option>
              {others.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )
        }
      >
        {tunnels.map((t) => (
          <Entry key={t.id} title={siteById(doc, otherEnd(doc, t, site.id)?.siteId ?? '')?.name ?? tunnelName(doc, t)} info={`${TUNNEL_LABEL[t.type]}, ${STATUS_LABEL[t.status]}`} status={t.status} onClick={() => pick('tunnel', t.id)} />
        ))}
        {!joined.size && <p className="text-sm text-soft">Noch keiner. Zieh im Schema eine Linie von Firewall zu Firewall.</p>}
      </Section>
      <Section
        title="Internetleitungen"
        action={
          <Button variant="ghost" className="min-h-7 px-2" icon={<Plus size={15} />} onClick={() => addUplink(site.id)}>
            Anlegen
          </Button>
        }
      >
        {lines.map((u) => (
          <Entry key={u.id} title={u.name} info={[u.speed, STATUS_LABEL[u.status]].filter(Boolean).join(', ')} status={u.status} onClick={() => pick('uplink', u.id)} />
        ))}
        {!lines.length && <p className="text-sm text-soft">Noch keine eingetragen.</p>}
      </Section>
      <Files targetId={site.id} />
      <Networks site={site} />
      <Place key={site.id} site={site} />
      <Section title="Notizen">
        <textarea className="field" aria-label="Notizen" rows={3} value={site.note ?? ''} onBlur={endGesture} onChange={(e) => changeSite(site.id, { note: e.target.value || undefined }, 'note')} />
      </Section>
    </Shell>
  );
}

const StatusField = ({ value, onChange }: { value: LinkStatus; onChange: (v: LinkStatus) => void }) => (
  <Field label="Zustand">
    <select className="field" value={value} onChange={(e) => onChange(e.target.value as LinkStatus)}>
      {LINK_STATUS.map((s) => (
        <option key={s} value={s}>
          {STATUS_LABEL[s]}
        </option>
      ))}
    </select>
  </Field>
);

/** Setzt Felder und lässt leere weg */
const patchIn = <T extends { id: string }>(list: T[], id: string, patch: Partial<T>) => {
  const x = list.find((y) => y.id === id);
  if (!x) return;
  Object.assign(x, patch);
  for (const k of Object.keys(patch) as (keyof T)[]) if (x[k] === undefined) delete x[k];
};

export function TunnelPanel({ tunnel: t }: { tunnel: Tunnel }) {
  const doc = useStore((s) => s.doc);
  const change = (patch: Partial<Tunnel>, tag?: string) => useStore.getState().update((d) => patchIn(d.tunnels, t.id, patch), tag && `tu-${tag}-${t.id}`);
  const ends = (['a', 'b'] as const).map((key) => ({ key, end: tunnelEnd(doc, t[key]) }));
  return (
    <Shell
      kicker={`Tunnel, ${STATUS_LABEL[t.status]}`}
      title={tunnelName(doc, t)}
      footer={
        <>
          <OutageButton id={t.id} />
          <Button variant="danger" icon={<Trash2 size={16} />} onClick={() => removeSelection({ type: 'tunnel', id: t.id })}>
            Löschen
          </Button>
        </>
      }
    >
      <SiteOutage id={t.id} />
      <div className="space-y-3 px-4 pb-4" onBlur={endGesture}>
        <Field label="Bezeichnung">
          <input className="field" maxLength={200} placeholder={tunnelName(doc, { ...t, name: undefined })} value={t.name ?? ''} onChange={(e) => change({ name: e.target.value || undefined }, 'name')} />
        </Field>
        <div className="grid grid-cols-2 gap-2.5">
          <Field label="Art">
            <select className="field" value={t.type} onChange={(e) => change({ type: e.target.value as Tunnel['type'] })}>
              {TUNNEL_TYPES.map((x) => (
                <option key={x} value={x}>
                  {TUNNEL_LABEL[x]}
                </option>
              ))}
            </select>
          </Field>
          <StatusField value={t.status} onChange={(status) => change({ status })} />
        </div>
      </div>
      {ends.map(({ key, end }) => {
        const site = end && siteById(doc, end.siteId);
        if (!end || !site) return null;
        const far = key === 'a' ? t.b : t.a;
        const ip = doc.uplinks.filter((u) => u.siteId === site.id && u.ip && (!end.device || !u.deviceId || u.deviceId === end.device.id)).map((u) => u.ip);
        return (
          <Section key={key} title={site.name} action={<Button variant="ghost" className="min-h-7 px-2" onClick={() => pick('site', site.id)}>Details</Button>}>
            <Field label="Endet an">
              <select
                className="field"
                value={t[key]}
                onChange={(e) => {
                  const problem = tunnelProblem({ ...doc, tunnels: doc.tunnels.filter((x) => x.id !== t.id) }, e.target.value, far);
                  if (problem) return useStore.getState().say(problem);
                  change({ [key]: e.target.value });
                }}
              >
                <option value={site.id}>Gerät nicht eingetragen</option>
                {gatewaysOf(doc, site.id).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </Field>
            <dl className="mt-1.5">
              <Row label="Gegenstelle">{ip.join(', ') || 'keine öffentliche IP eingetragen'}</Row>
              <Row label="Netze">{site.networks.join(', ') || 'nicht eingetragen'}</Row>
            </dl>
          </Section>
        );
      })}
      <Section title="Notizen">
        <textarea className="field" aria-label="Notizen" placeholder="Keine Schlüssel oder Passwörter, nur wo sie liegen" rows={3} value={t.note ?? ''} onBlur={endGesture} onChange={(e) => change({ note: e.target.value || undefined }, 'note')} />
      </Section>
    </Shell>
  );
}

export function UplinkPanel({ uplink: u }: { uplink: Uplink }) {
  const doc = useStore((s) => s.doc);
  const site = siteById(doc, u.siteId);
  const change = (patch: Partial<Uplink>, tag?: string) => useStore.getState().update((d) => patchIn(d.uplinks, u.id, patch), tag && `up-${tag}-${u.id}`);
  return (
    <Shell
      kicker={`Internetleitung, ${STATUS_LABEL[u.status]}`}
      title={uplinkName(doc, u)}
      onRename={(name) => change({ name }, 'name')}
      footer={
        <>
          <OutageButton id={u.id} />
          <Button variant="danger" icon={<Trash2 size={16} />} onClick={() => removeSelection({ type: 'uplink', id: u.id })}>
            Löschen
          </Button>
        </>
      }
    >
      <SiteOutage id={u.id} />
      <dl className="px-4 pb-3">
        <Row label="Standort">
          <LinkButton onClick={() => pick('site', u.siteId)}>{site?.name}</LinkButton>
        </Row>
      </dl>
      <div className="grid grid-cols-2 gap-2.5 px-4 pb-4" onBlur={endGesture}>
        <Field label="Endet an">
          <select className="field" value={u.deviceId ?? ''} onChange={(e) => change({ deviceId: e.target.value || undefined })}>
            <option value="">nicht eingetragen</option>
            {gatewaysOf(doc, u.siteId).map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </Field>
        <StatusField value={u.status} onChange={(status) => change({ status })} />
        <Field label="Öffentliche IP">
          <input className="field" maxLength={200} value={u.ip ?? ''} onChange={(e) => change({ ip: e.target.value || undefined }, 'ip')} />
        </Field>
        <Field label="Geschwindigkeit">
          <input className="field" maxLength={200} placeholder="250/50 Mbit/s" value={u.speed ?? ''} onChange={(e) => change({ speed: e.target.value || undefined }, 'speed')} />
        </Field>
        <div className="col-span-2">
          <Field label="Notizen (keine Zugangsdaten)">
            <textarea className="field" rows={3} value={u.note ?? ''} onChange={(e) => change({ note: e.target.value || undefined }, 'note')} />
          </Field>
        </div>
      </div>
    </Shell>
  );
}

/** Tunnel und Leitungen im Detailfeld einer Firewall */
export function GatewayLinks({ device }: { device: Device }) {
  const doc = useStore((s) => s.doc);
  const here = tunnelEnd(doc, device.id)!.siteId;
  const tunnels = doc.tunnels.filter((t) => t.a === device.id || t.b === device.id);
  const lines = doc.uplinks.filter((u) => u.deviceId === device.id);
  const others = siteList(doc).filter((s) => s.id !== here);
  if (!others.length && !lines.length) return null;
  return (
    <Section
      title="Tunnel und Internet"
      action={
        others.length > 0 && (
          <select aria-label="Tunnel anlegen" className="min-h-8 max-w-40 rounded-lg border border-line bg-panel px-2 text-sm font-medium" value="" onChange={(e) => addTunnel(device.id, e.target.value)}>
            <option value="" disabled>
              Tunnel zu …
            </option>
            {others.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )
      }
    >
      {tunnels.map((t) => (
        <Entry key={t.id} title={siteById(doc, otherEnd(doc, t, here)?.siteId ?? '')?.name ?? ''} info={`${TUNNEL_LABEL[t.type]}, ${STATUS_LABEL[t.status]}`} status={t.status} onClick={() => pick('tunnel', t.id)} />
      ))}
      {lines.map((u) => (
        <Entry key={u.id} title={u.name} info={[u.ip, u.speed].filter(Boolean).join(', ')} status={u.status} onClick={() => pick('uplink', u.id)} />
      ))}
      {!tunnels.length && !lines.length && <p className="text-sm text-soft">Nichts eingetragen.</p>}
    </Section>
  );
}
