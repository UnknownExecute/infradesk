import { Download, Plus, Printer, Search, Trash2 } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { CATEGORY_LABEL, COMPANY, deviceType, today, uid } from '@infradesk/model';
import { cableAt, deviceLabel, itemOf, personOf, resolvePort, placeName, trace, type PortRef } from '@infradesk/model';
import { locked, addPerson, removeSelection, showDevice, showItem, useStore } from '../model/store';
import type { Cable, Doc, Task } from '@infradesk/model';
import { ConnectionsTab } from './connections';
import { NetworkTab } from './network';
import { EvidenceTab, SecurityTab } from './security';
import { targetName } from '../panels/dialogs';
import { tracePortOf } from '../plan/geometry';
import { Button, daysUntil, dueText, dueTone, formatDate, IconButton, Segmented } from '../ui/kit';

export const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');

export function Page({ title, info, tools, children }: { title: string; info?: string; tools?: ReactNode; children: ReactNode }) {
  return (
    <main className="absolute inset-0 overflow-y-auto bg-panel pt-14">
      <div className="mx-auto max-w-6xl px-4 pt-7 pb-16 sm:px-8">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold [font-stretch:88%]">{title}</h1>
            {info && <p className="mt-1 text-soft">{info}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2 print:hidden">{tools}</div>
        </div>
        {children}
      </div>
    </main>
  );
}

export const Filter = ({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) => (
  <div className="relative">
    <Search size={16} className="absolute top-3 left-3 text-soft" aria-hidden />
    <input className="field w-64 pl-9" aria-label={placeholder} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
  </div>
);

export const Table = ({ head, children }: { head: string[]; children: ReactNode }) => (
  <div className="overflow-x-auto">
    <table className="w-full border-collapse text-sm">
      <thead>
        <tr className="border-b-2 border-ink text-left">
          {head.map((h) => (
            <th key={h} className="px-3 py-2 font-semibold whitespace-nowrap first:pl-0">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  </div>
);
export const TD = 'px-3 py-2.5 align-top first:pl-0';
export const TR = 'border-b border-line hover:bg-sunk/70';

export const download = (name: string, text: string, type: string) => downloadBlob(name, new Blob([text], { type }));

export function downloadBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const plug = (doc: Doc, p: PortRef | undefined) =>
  p ? `${deviceLabel(doc, p.device)}${p.def.key === 'lan' ? '' : `, Port ${p.def.label}`}` : '';

const isFixed = (doc: Doc, c: Cable) => [c.a, c.b].some((p) => resolvePort(doc, p)?.def.side === 'rear' && resolvePort(doc, p)?.def.through);

/** Verhindert, dass Tabellenprogramme Zellen als Formel ausführen */
export const csvCell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replaceAll('"', '""')}"`;

export function CablesView() {
  const doc = useStore((s) => s.doc);
  const [q, setQ] = useState('');
  const [fixed, setFixed] = useState(false);
  const rows = useMemo(
    () =>
      doc.cables
        .map((cable) => {
          const t = trace(doc, cable.a);
          const ends = [t.ports[0]!, t.ports[t.ports.length - 1]!].map((p) => resolvePort(doc, p));
          return { cable, a: plug(doc, resolvePort(doc, cable.a)), b: plug(doc, resolvePort(doc, cable.b)), way: ends.map((e) => (e ? deviceLabel(doc, e.device) : '')).join(' bis '), inWall: isFixed(doc, cable) };
        })
        .filter((r) => (fixed || !r.inWall) && norm(`${r.a} ${r.b} ${r.way} ${r.cable.label ?? ''} ${r.cable.type}`).includes(norm(q))),
    [doc, q, fixed],
  );
  const open = (c: Cable) => {
    const p = resolvePort(doc, c.b)!;
    const pa = resolvePort(doc, c.a)!;
    const target = itemOf(doc, p.device)?.rack ? p : pa;
    showDevice(target.device.id, target.id);
  };
  const csv = () =>
    download(
      'patchliste.csv',
      `\uFEFF${[['Von', 'Nach', 'Strecke', 'Typ', 'Länge (m)', 'Beschriftung'], ...rows.map((r) => [r.a, r.b, r.way, r.cable.type, `${r.cable.length ?? ''}`.replace('.', ','), r.cable.label ?? ''])].map((r) => r.map(csvCell).join(';')).join('\r\n')}`,
      'text/csv',
    );
  return (
    <Page
      title="Verkabelung"
      info={`${doc.cables.length} Kabel, davon ${doc.cables.filter((c) => isFixed(doc, c)).length} fest verlegt`}
      tools={
        <>
          <Filter value={q} onChange={setQ} placeholder="Port, Person oder Gerät" />
          <label className="flex min-h-9 items-center gap-2 px-1 text-sm">
            <input type="checkbox" className="size-4 accent-ink" checked={fixed} onChange={(e) => setFixed(e.target.checked)} />
            Fest verlegte zeigen
          </label>
          <Button icon={<Download size={16} />} onClick={csv}>
            CSV
          </Button>
          <Button icon={<Printer size={16} />} onClick={() => window.print()}>
            Drucken
          </Button>
        </>
      }
    >
      <Table head={['Von', 'Nach', 'Gesamte Strecke', 'Typ', 'Länge']}>
        {rows.map(({ cable, a, b, way }) => (
          <tr key={cable.id} className={TR}>
            <td className={TD}>
              <button type="button" onClick={() => open(cable)} className="flex items-center gap-2.5 text-left font-medium underline-offset-4 hover:underline">
                <span className="size-3 shrink-0 rounded-full" style={{ background: cable.color }} />
                {a}
              </button>
            </td>
            <td className={TD}>{b}</td>
            <td className={`${TD} text-soft`}>{way}</td>
            <td className={TD}>{cable.type}</td>
            <td className={`${TD} tabular-nums whitespace-nowrap`}>{cable.length !== undefined ? `${`${cable.length}`.replace('.', ',')} m` : ''}</td>
          </tr>
        ))}
      </Table>
      {!rows.length && <p className="py-10 text-center text-soft">Keine Kabel gefunden.</p>}
    </Page>
  );
}

export function DevicesView() {
  const tab = useStore((s) => s.devicesTab);
  const tabs = (
    <Segmented
      label="Bereich der Geräte"
      value={tab}
      onChange={(devicesTab) => useStore.setState({ devicesTab })}
      options={[
        { id: 'plan', label: 'Im Plan' },
        { id: 'network', label: 'Im Netz gefunden' },
        { id: 'connections', label: 'Anbindungen' },
      ]}
    />
  );
  if (tab === 'plan') return <DeviceTable tabs={tabs} />;
  if (tab === 'connections')
    return (
      <Page title="Geräte" info="Vergleicht, was Proxmox, Firewalls, Omada und Docker melden, mit dem Plan." tools={tabs}>
        <ConnectionsTab />
      </Page>
    );
  return (
    <Page title="Geräte" info="Vergleicht, was im Netz antwortet, mit dem Plan." tools={tabs}>
      <NetworkTab />
    </Page>
  );
}

function DeviceTable({ tabs }: { tabs: ReactNode }) {
  const doc = useStore((s) => s.doc);
  const [q, setQ] = useState('');
  const rows = doc.devices
    .map((device) => {
      const type = deviceType(device.typeId);
      const item = itemOf(doc, device);
      return {
        device,
        type,
        place: item ? `${item.name === device.name ? '' : item.name}${device.unit !== undefined ? `, HE ${device.unit}` : ''}`.replace(/^, /, '') : '',
        room: item ? (placeName(doc, item) ?? '') : '',
        person: personOf(doc, device)?.name ?? '',
        ports: type.ports.filter((p) => p.side === 'front' || !p.through),
      };
    })
    .filter((r) => !['blank', 'cable-guide'].includes(r.type.category))
    .filter((r) => norm(`${r.device.name} ${r.type.vendor} ${r.type.model} ${CATEGORY_LABEL[r.type.category]} ${r.place} ${r.room} ${r.person} ${r.device.ip ?? ''} ${r.device.mac ?? ''} ${r.device.serial ?? ''}`).includes(norm(q)));
  return (
    <Page title="Geräte" info={`${rows.length} Geräte`} tools={
        <>
          {tabs}
          <Filter value={q} onChange={setQ} placeholder="Name, Modell, IP oder Raum" />
        </>
      }
    >
      <Table head={['Name', 'Modell', 'IP-Adresse', 'Standort', 'Ports belegt', 'Gekauft']}>
        {rows.map(({ device, type, place, room, person, ports }) => (
          <tr key={device.id} className={TR}>
            <td className={TD}>
              <button type="button" onClick={() => showDevice(device.id)} className="text-left font-medium underline-offset-4 hover:underline">
                {device.name}
              </button>
              {person && <div className="text-soft">{person}</div>}
            </td>
            <td className={TD}>
              {type.vendor === 'Standard' ? '' : `${type.vendor} `}
              {type.model}
            </td>
            <td className={`${TD} tabular-nums`}>{device.ip}</td>
            <td className={TD}>
              {room}
              {place && <div className="text-soft">{place}</div>}
            </td>
            <td className={`${TD} tabular-nums`}>{ports.length > 0 && `${ports.filter((p) => cableAt(doc, `${device.id}:${p.key}`)).length} von ${ports.length}`}</td>
            <td className={`${TD} tabular-nums`}>{device.bought && formatDate(device.bought)}</td>
          </tr>
        ))}
      </Table>
      {!rows.length && <p className="py-10 text-center text-soft">Keine Geräte gefunden.</p>}
    </Page>
  );
}

export function PeopleView() {
  const doc = useStore((s) => s.doc);
  const { update, endGesture } = useStore.getState();
  const [q, setQ] = useState('');
  const seated = doc.people.filter((p) => doc.items.some((i) => i.personId === p.id)).length;
  const rows = doc.people.filter((p) => norm(`${p.name} ${p.role}`).includes(norm(q)));
  return (
    <Page
      title="Personen"
      info={`${seated} von ${doc.people.length} haben einen Platz im Plan`}
      tools={
        <>
          <Filter value={q} onChange={setQ} placeholder="Name oder Funktion" />
          <Button variant="solid" icon={<Plus size={16} />} onClick={() => (setQ(''), addPerson({ name: 'Neue Person', role: '' }))}>
            Person
          </Button>
        </>
      }
    >
      <Table head={['Name', 'Funktion', 'Telefon', 'Platz', '']}>
        {rows.map((p) => {
          const desk = doc.items.find((i) => i.personId === p.id);
          const edit = (key: 'name' | 'role' | 'phone', label: string) => (
            <input
              aria-label={`${label} von ${p.name}`}
              className="-ml-2 w-full min-w-28 rounded-md bg-transparent px-2 py-1 hover:bg-sunk focus:bg-sunk"
              value={p[key] ?? ''}
              onBlur={endGesture}
              onChange={(e) => update((d) => void (d.people.find((x) => x.id === p.id)![key] = e.target.value), `p-${key}-${p.id}`)}
            />
          );
          return (
            <tr key={p.id} className={TR}>
              <td className={`${TD} font-medium`}>{edit('name', 'Name')}</td>
              <td className={TD}>{edit('role', 'Funktion')}</td>
              <td className={TD}>{edit('phone', 'Telefon')}</td>
              <td className={TD}>
                {desk ? (
                  <button type="button" className="py-1 text-left font-medium underline underline-offset-4" onClick={() => showItem(desk.id, {traced: tracePortOf(doc, desk), outageId: undefined })}>
                    {desk.name}, {placeName(doc, desk)}
                  </button>
                ) : (
                  <span className="inline-block py-1 text-soft">kein Platz</span>
                )}
              </td>
              <td className={TD}>
                <IconButton label={`${p.name} löschen`} onClick={() => removeSelection({ type: 'person', id: p.id })}>
                  <Trash2 size={15} />
                </IconButton>
              </td>
            </tr>
          );
        })}
      </Table>
    </Page>
  );
}

const TABS = [
  { id: 'dates', label: 'Termine' },
  { id: 'security', label: 'Sicherheit (ISO 27001)' },
  { id: 'evidence', label: 'Nachweise' },
] as const;
const TAB_INFO: Record<(typeof TABS)[number]['id'], string> = {
  dates: 'Wartungen für ein Gerät planst du direkt am Gerät, am Schrank oder am Dienst.',
  security: 'Wiederkehrende Aufgaben, die Audits verlangen und die auch ohne Audit schützen.',
  evidence: 'Was wann von wem gemacht wurde.',
};

export function MaintenanceView() {
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('dates');
  const add = () => {
    const id = uid('t');
    useStore.getState().update((d) => void d.tasks.push({ id, title: 'Neue Aufgabe', targetId: COMPANY, due: today(), everyMonths: 0, steps: [] }));
    if (!locked()) useStore.setState({ taskId: id });
  };
  return (
    <Page
      title={tab === 'evidence' ? 'Wartungsnachweise' : 'Wartung'}
      info={TAB_INFO[tab]}
      tools={
        <>
          <Segmented label="Bereich der Wartung" value={tab} onChange={setTab} options={[...TABS]} />
          {tab === 'dates' && (
            <Button icon={<Plus size={16} />} onClick={add}>
              Aufgabe für die Firma
            </Button>
          )}
        </>
      }
    >
      {tab === 'dates' ? <Dates /> : tab === 'security' ? <SecurityTab /> : <EvidenceTab />}
    </Page>
  );
}

function Dates() {
  const doc = useStore((s) => s.doc);
  const tasks = [...doc.tasks].sort((a, b) => a.due.localeCompare(b.due));
  const groups: { title: string; tasks: Task[] }[] = [
    { title: 'Überfällig', tasks: tasks.filter((t) => daysUntil(t.due) < 0) },
    { title: 'In den nächsten zwei Wochen', tasks: tasks.filter((t) => daysUntil(t.due) >= 0 && daysUntil(t.due) <= 14) },
    { title: 'Später', tasks: tasks.filter((t) => daysUntil(t.due) > 14) },
  ].filter((g) => g.tasks.length);
  const log = Object.entries(doc.history)
    .flatMap(([id, list]) => list.map((h) => ({ ...h, targetId: id })))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 30);
  return (
      <div className="grid gap-10 lg:grid-cols-[1.5fr_1fr]">
        <div className="space-y-7">
          {groups.map((g) => (
            <section key={g.title}>
              <h2 className="mb-2 text-lg font-semibold">{g.title}</h2>
              <ul className="space-y-2">
                {g.tasks.map((t) => {
                  const tone = dueTone(t.due);
                  const done = t.steps.filter((s) => s.done).length;
                  return (
                    <li key={t.id}>
                      <button type="button" onClick={() => useStore.setState({ taskId: t.id })} className={`flex w-full items-center gap-4 rounded-xl px-4 py-3 text-left hover:ring-2 hover:ring-ink ${tone === 'bad' ? 'bg-bad/10' : 'bg-sunk'}`}>
                        <span className="min-w-0 flex-1">
                          <span className="block font-semibold">{t.title}</span>
                          <span className="block text-sm text-soft">{targetName(doc, t.targetId)}</span>
                        </span>
                        <span className="text-right text-sm">
                          <span className={`block font-medium ${tone === 'bad' ? 'text-bad' : tone === 'warn' ? 'text-warn' : ''}`}>{dueText(t.due)}</span>
                          <span className="block text-soft">
                            {t.steps.length ? `${done} von ${t.steps.length} Schritten` : formatDate(t.due)}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          {!groups.length && <p className="text-soft">Keine Wartung geplant.</p>}
        </div>
        <section>
          <h2 className="mb-2 text-lg font-semibold">Zuletzt gemacht</h2>
          <ol className="space-y-3 text-sm">
            {log.map((h) => (
              <li key={h.id}>
                <div className="text-soft">
                  {formatDate(h.date)}, {h.target ?? targetName(doc, h.targetId)}, {h.by}
                </div>
                <div>{h.text}</div>
              </li>
            ))}
            {!log.length && <li className="text-soft">Noch keine Einträge.</li>}
          </ol>
        </section>
      </div>
  );
}
