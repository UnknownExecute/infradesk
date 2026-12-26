import { CATEGORY_LABEL, COMPANY, deviceType, fileTarget, itemOf, placeName, today } from '@infradesk/model';
import { FileDown, QrCode } from 'lucide-react';
import { useState } from 'react';
import { request } from '../api';
import { useStore } from '../model/store';
import { flush, useSync } from '../model/sync';
import { AddFiles, FileGrid } from '../panels/files';
import { Button, Field, Segmented } from '../ui/kit';
import { downloadBlob, Filter, norm, Page } from './tables';

const TABS = [
  { id: 'files', label: 'Fotos und Dokumente' },
  { id: 'report', label: 'Bericht' },
  { id: 'labels', label: 'QR-Etiketten' },
] as const;
type Tab = (typeof TABS)[number]['id'];
const INFO: Record<Tab, string> = {
  files: 'Alles, was zu Geräten, Schränken, Standorten und zur Firma abgelegt ist.',
  report: 'Die ganze Dokumentation als PDF, zum Ablegen, Drucken oder Weitergeben.',
  labels: 'Aufkleber für Schränke und Geräte. Ein Scan mit dem Handy öffnet sie in InfraDesk.',
};

export function DocsView() {
  const [tab, setTab] = useState<Tab>('files');
  return (
    <Page title="Dokumentation" info={INFO[tab]} tools={<Segmented label="Bereich der Dokumentation" value={tab} onChange={setTab} options={[...TABS]} />}>
      {tab === 'files' ? <FilesTab /> : tab === 'report' ? <ReportTab /> : <LabelsTab />}
    </Page>
  );
}

function FilesTab() {
  const doc = useStore((s) => s.doc);
  const [q, setQ] = useState('');
  const files = doc.files.map((f) => ({ ...f, where: fileTarget(doc, f.targetId) })).filter((f) => norm(`${f.name} ${f.note ?? ''} ${f.where}`).includes(norm(q)));
  const groups = [...new Map(files.map((f) => [f.targetId, f.where]))]
    .sort(([a, x], [b, y]) => Number(b === COMPANY) - Number(a === COMPANY) || x.localeCompare(y, 'de'))
    .map(([id, where]) => ({ id, where, list: files.filter((f) => f.targetId === id) }));
  return (
    <>
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <Filter value={q} onChange={setQ} placeholder="Name, Notiz oder Gerät" />
        <AddFiles targetId={COMPANY} label="Datei zur Firma" />
      </div>
      {groups.map(({ id, where, list }) => (
        <section key={id} className="mb-7">
          <h2 className="mb-2 text-lg font-semibold">{where}</h2>
          <FileGrid files={list} wide />
        </section>
      ))}
      {!doc.files.length && <p className="max-w-xl text-soft">Noch nichts abgelegt. Fotos und Dokumente zu einem Gerät oder Schrank fügst du in dessen Details hinzu, Verträge und Allgemeines hier zur Firma.</p>}
      {doc.files.length > 0 && !files.length && <p className="py-10 text-center text-soft">Nichts gefunden.</p>}
    </>
  );
}

/** Holt ein PDF vom Dienst. Vorher wird gespeichert, damit nichts fehlt. */
function usePdf() {
  const [busy, setBusy] = useState(false);
  const { say } = useStore.getState();
  const get = async (name: string, method: 'GET' | 'POST', path: string, body?: unknown) => {
    setBusy(true);
    try {
      if (!(await flush())) throw new Error('Die letzten Änderungen sind noch nicht gespeichert.');
      const res = await request(method, `/tenants/${useSync.getState().tenantId}/${path}`, body);
      downloadBlob(name, await res.blob());
    } catch (e) {
      say(e instanceof TypeError ? 'InfraDesk ist gerade nicht erreichbar.' : (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { busy, get };
}

const PARTS = [
  ['sites', 'Standorte und Netze', 'IP-Bereiche, Internet, Tunnel'],
  ['plans', 'Raumpläne', 'Grundriss je Standort'],
  ['people', 'Personen und Arbeitsplätze', 'Namen, Telefon und E-Mail'],
  ['racks', 'Schränke', 'Vorderansicht mit belegten Ports'],
  ['devices', 'Geräte', 'Modell, IP, Seriennummer, Kaufdatum'],
  ['services', 'Dienste', 'Versionen und Ende der Sicherheitsupdates'],
  ['cables', 'Verkabelung', 'Patchliste'],
  ['maintenance', 'Wartung', 'Geplantes und Nachweise der letzten 12 Monate'],
  ['files', 'Fotos und Dokumente', 'Fotos im Bericht, Dokumente als Liste'],
] as const;

function ReportTab() {
  const company = useStore((s) => s.doc.company);
  const [off, setOff] = useState<string[]>([]);
  const { busy, get } = usePdf();
  const parts = PARTS.map(([id]) => id).filter((id) => !off.includes(id));
  return (
    <div className="max-w-2xl">
      <fieldset className="mb-6">
        <legend className="mb-2 font-semibold">Was soll hinein?</legend>
        <ul className="divide-y divide-line">
          {PARTS.map(([id, label, info]) => (
            <li key={id}>
              <label className="flex min-h-12 items-center gap-3 py-1.5">
                <input type="checkbox" className="size-5 accent-ink" checked={!off.includes(id)} onChange={(e) => setOff(e.target.checked ? off.filter((x) => x !== id) : [...off, id])} />
                <span className="flex-1">
                  <span className="font-medium">{label}</span>
                  <span className="block text-sm text-soft">{info}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      <Button variant="solid" icon={<FileDown size={17} />} disabled={busy || !parts.length} onClick={() => void get(`IT-Dokumentation ${company} ${today()}.pdf`, 'GET', `report?parts=${parts.join(',')}`)}>
        {busy ? 'Wird erstellt …' : 'PDF erstellen'}
      </Button>
      <p className="mt-3 text-sm text-soft">Der Bericht zeigt den Aufbau des Netzes und Namen. Gib ihn nur an Leute, die das sehen dürfen.</p>
    </div>
  );
}

const FORMATS = [
  { id: 'a4-24', label: 'A4-Bogen, 24 Stück (70 × 37 mm)', perPage: 24 },
  { id: 'a4-8', label: 'A4-Bogen, 8 Stück (105 × 74 mm)', perPage: 8 },
  { id: 'roll-62', label: 'Etikettendrucker, 62 × 29 mm', perPage: 1 },
  { id: 'roll-89', label: 'Etikettendrucker, 89 × 36 mm', perPage: 1 },
];
const ORIGIN = 'infradesk.label-origin';

function LabelsTab() {
  const doc = useStore((s) => s.doc);
  const racks = doc.items.filter((i) => i.rack).map((i) => ({ id: i.id, name: i.name, info: placeName(doc, i) ?? '' }));
  const devices = doc.devices
    .filter((d) => !['blank', 'cable-guide'].includes(deviceType(d.typeId).category))
    .map((d) => {
      const item = itemOf(doc, d);
      return { id: d.id, name: d.name, info: [CATEGORY_LABEL[deviceType(d.typeId).category], item && item.name !== d.name && item.name, item && placeName(doc, item)].filter(Boolean).join(', ') };
    });
  const [picked, setPicked] = useState(() => new Set(racks.map((r) => r.id)));
  const [q, setQ] = useState('');
  const [format, setFormat] = useState(FORMATS[0]!);
  const [skip, setSkip] = useState(0);
  const [origin, setOrigin] = useState(() => localStorage.getItem(ORIGIN) ?? location.origin);
  const { busy, get } = usePdf();
  const url = URL.canParse(origin) && /^https?:$/.test(new URL(origin).protocol) ? new URL(origin) : undefined;
  const onlyHere = !!url && ['localhost', '127.0.0.1'].includes(url.hostname);
  const ids = [...racks, ...devices].map((x) => x.id).filter((id) => picked.has(id));
  const toggle = (list: string[], on: boolean) => {
    const next = new Set(picked);
    for (const id of list) if (on) next.add(id); else next.delete(id);
    setPicked(next);
  };
  const group = (title: string, all: typeof racks) => {
    const list = all.filter((x) => norm(`${x.name} ${x.info}`).includes(norm(q)));
    if (!list.length) return null;
    const every = list.every((x) => picked.has(x.id));
    return (
      <section className="mb-6">
        <div className="mb-1 flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{title}</h2>
          <Button variant="ghost" onClick={() => toggle(list.map((x) => x.id), !every)}>
            {every ? 'Keine' : 'Alle'}
          </Button>
        </div>
        <ul className="divide-y divide-line">
          {list.map((x) => (
            <li key={x.id}>
              <label className="flex min-h-11 items-center gap-3 py-1 text-sm">
                <input type="checkbox" className="size-5 accent-ink" checked={picked.has(x.id)} onChange={(e) => toggle([x.id], e.target.checked)} />
                <span className="font-medium">{x.name}</span>
                <span className="min-w-0 flex-1 truncate text-soft">{x.info}</span>
              </label>
            </li>
          ))}
        </ul>
      </section>
    );
  };
  return (
    <div className="grid gap-10 lg:grid-cols-[1fr_320px]">
      <div className="min-w-0">
        <div className="mb-5">
          <Filter value={q} onChange={setQ} placeholder="Schrank, Gerät oder Raum" />
        </div>
        {group('Schränke', racks)}
        {group('Geräte', devices)}
        {!racks.length && !devices.length && <p className="text-soft">Im Plan gibt es noch keine Schränke und Geräte.</p>}
      </div>
      <div className="space-y-4 lg:sticky lg:top-6 lg:self-start">
        <Field label="Etiketten">
          <select className="field" value={format.id} onChange={(e) => setFormat(FORMATS.find((f) => f.id === e.target.value)!)}>
            {FORMATS.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
        </Field>
        {format.perPage > 1 && (
          <Field label="Schon verbrauchte Etiketten auf dem Bogen">
            <input type="number" min={0} max={format.perPage - 1} className="field" value={skip} onChange={(e) => setSkip(Math.min(format.perPage - 1, Math.max(0, Math.trunc(Number(e.target.value)) || 0)))} />
          </Field>
        )}
        <Field label="Adresse von InfraDesk im QR-Code">
          <input
            type="url"
            className="field"
            value={origin}
            onChange={(e) => {
              setOrigin(e.target.value);
              localStorage.setItem(ORIGIN, e.target.value);
            }}
          />
        </Field>
        {!url && <p className="text-sm text-bad">Die Adresse muss mit http:// oder https:// beginnen.</p>}
        {onlyHere && <p className="rounded-lg bg-sunk p-3 text-sm">Diese Adresse gilt nur an diesem Computer, ein Handy erreicht sie nicht. Trage die Adresse eures Servers ein, bevor du druckst.</p>}
        <Button
          variant="solid"
          className="w-full"
          icon={<QrCode size={17} />}
          disabled={busy || !ids.length || !url}
          onClick={() => void get(`Etiketten ${doc.company}.pdf`, 'POST', 'labels', { ids, format: format.id, skip: Math.min(skip, format.perPage - 1), origin: url!.origin })}
        >
          {busy ? 'Wird erstellt …' : ids.length === 1 ? 'Ein Etikett erstellen' : `${ids.length} Etiketten erstellen`}
        </Button>
        <p className="text-sm text-soft">Beim Drucken „Tatsächliche Größe“ wählen. Ändert sich die Adresse später, müssen die Etiketten neu gedruckt werden.</p>
      </div>
    </div>
  );
}
