import { useInfiniteQuery } from '@tanstack/react-query';
import { deviceLabel, resolvePort, tunnelName, type Tunnel, type Data, type Doc, type Kind } from '@infradesk/model';
import { useEffect } from 'react';
import { api } from '../api';
import { useStore } from '../model/store';
import { flush, useSync } from '../model/sync';
import { targetName } from '../panels/dialogs';
import { Button } from '../ui/kit';
import { Page } from './tables';

interface Entry {
  kind: Kind;
  id: string;
  before: Data | null;
  after: Data | null;
}
interface Group {
  seq: number;
  at: string;
  actor: string;
  source: string;
  total: number;
  changes: Entry[];
}

const KIND: Record<Kind, string> = {
  settings: 'Firma', room: 'Raum', opening: 'Tür oder Fenster', person: 'Person', item: 'Objekt', device: 'Gerät',
  cable: 'Kabel', service: 'Dienst', task: 'Wartung', history: 'Verlaufseintrag', vlan: 'VLAN', site: 'Standort', tunnel: 'Tunnel', uplink: 'Internetleitung', file: 'Datei',
};
const FIELD: Record<string, string> = {
  company: 'Firma', floor: 'Etage', name: 'Name', role: 'Funktion', email: 'E-Mail', phone: 'Telefon', personId: 'Person',
  rack: 'Schrankgröße', ip: 'IP-Adresse', mac: 'MAC-Adresse', serial: 'Seriennummer', firmware: 'Firmware', note: 'Notiz', bought: 'Kaufdatum', unit: 'Höheneinheit',
  itemId: 'Standort', color: 'Farbe', type: 'Kabeltyp', length: 'Länge', label: 'Beschriftung', title: 'Titel', due: 'Fälligkeit',
  template: 'Vorlage', target: 'Objekt', parentId: 'Läuft in', product: 'Produkt', version: 'Version', port: 'Port', url: 'Adresse', ownerId: 'Verantwortlich', backup: 'Sicherung', dependsOn: 'Abhängigkeiten', kind: 'Art', deviceId: 'Gerät',
  everyMonths: 'Wiederholung', steps: 'Checkliste', text: 'Text', date: 'Datum', vlan: 'VLAN', targetId: 'Objekt',
  address: 'Anschrift', networks: 'IP-Bereiche', lat: 'Lage auf der Karte', lon: 'Lage auf der Karte', turn: 'Drehung', status: 'Zustand', speed: 'Geschwindigkeit', a: 'Endpunkt', b: 'Endpunkt', siteId: 'Standort',
  x: 'Position', y: 'Position', trunkY: 'Kabeltrasse', w: 'Größe', h: 'Größe', len: 'Größe', rot: 'Drehung', flip: 'Anschlag', dir: 'Ausrichtung',
};
/** Nur bei diesen Feldern sagt der Wert selbst etwas aus */
const SHOW = new Set(['company', 'floor', 'name', 'role', 'email', 'phone', 'ip', 'mac', 'serial', 'firmware', 'bought', 'unit', 'type', 'length', 'label', 'title', 'due', 'vlan', 'version', 'port', 'url', 'backup', 'product', 'address', 'networks', 'speed']);

const port = (doc: Doc, id: string) => {
  const p = resolvePort(doc, id);
  return p ? `${deviceLabel(doc, p.device)}${p.def.key === 'lan' ? '' : `, Port ${p.def.label}`}` : 'entferntes Gerät';
};

function subject(doc: Doc, { kind, id, before, after }: Entry) {
  const d = (after ?? before)!;
  if (kind === 'cable') return `Kabel von ${port(doc, d.a as string)} nach ${port(doc, d.b as string)}`;
  if (kind === 'vlan') return `VLAN an ${port(doc, id)}`;
  if (kind === 'history') return `Verlauf von ${targetName(doc, d.targetId as string)}: ${d.text as string}`;
  if (kind === 'tunnel') return `Tunnel ${tunnelName(doc, d as unknown as Tunnel)}`;
  if (kind === 'settings') return 'Angaben zur Firma';
  const name = (before?.name ?? before?.title ?? d.name ?? d.title) as string | undefined;
  return name ? `${KIND[kind]} ${name}` : KIND[kind];
}

const value = (v: unknown) => (v === undefined || v === '' ? 'leer' : `„${String(v)}“`);

function details({ before, after }: Entry) {
  if (!before || !after) return '';
  const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
  const text = changed.map((k) => (SHOW.has(k) ? `${FIELD[k]} von ${value(before[k])} auf ${value(after[k])}` : (FIELD[k] ?? k)));
  return [...new Set(text)].join(', ');
}

/** Leer heißt: von Hand geändert */
const SOURCE: Record<string, string> = { 'ai-approved': 'Vorschlag der KI, freigegeben', ai: 'Von der KI eingetragen' };

const when = new Intl.DateTimeFormat('de-AT', { dateStyle: 'medium', timeStyle: 'short' });

export function LogView() {
  const doc = useStore((s) => s.doc);
  const tenantId = useSync((s) => s.tenantId);
  const status = useSync((s) => s.status);
  const { data, error, hasNextPage, fetchNextPage, isFetching, refetch } = useInfiniteQuery({
    queryKey: ['log', tenantId],
    queryFn: async ({ pageParam }) => {
      await flush();
      return api<Group[]>('GET', `/tenants/${tenantId}/log${pageParam ? `?before=${pageParam}` : ''}`);
    },
    initialPageParam: 0,
    getNextPageParam: (page) => (page.length && page.at(-1)!.seq > 1 ? page.at(-1)!.seq : undefined),
    gcTime: 0,
  });
  // Auch Änderungen zeigen, die hier per Rückgängig entstehen
  useEffect(() => {
    if (status === 'saved') void refetch();
  }, [status, refetch]);
  const groups = data?.pages.flat() ?? [];
  return (
    <Page title="Protokoll" info="Jede Änderung mit Person und Zeitpunkt. Einträge lassen sich nicht ändern oder löschen.">
      {error && (
        <p role="alert" className="text-bad">
          Das Protokoll konnte nicht geladen werden.
        </p>
      )}
      <ol className="divide-y divide-line">
        {groups.map((g) => (
          <li key={g.seq} className="grid gap-x-6 gap-y-1 py-3 text-sm sm:grid-cols-[180px_1fr]">
            <div>
              <div className="font-medium">{g.actor}</div>
              <div className="text-soft">{when.format(new Date(g.at))}</div>
              {SOURCE[g.source] && <div className="text-soft">{SOURCE[g.source]}</div>}
            </div>
            <ul className="min-w-0 space-y-1">
              {g.seq === 1 && <li className="font-medium">Kunde mit {g.total} Einträgen angelegt</li>}
              {(g.seq === 1 ? [] : g.changes).map((c) => (
                <li key={`${c.kind}/${c.id}`} className="break-words">
                  <span className="font-medium">{subject(doc, c)}</span> {c.before ? (c.after ? 'geändert' : 'entfernt') : 'angelegt'}
                  {details(c) && <span className="text-soft">: {details(c)}</span>}
                </li>
              ))}
              {g.seq > 1 && g.total > g.changes.length && <li className="text-soft">und {g.total - g.changes.length} weitere Änderungen</li>}
            </ul>
          </li>
        ))}
      </ol>
      {hasNextPage && (
        <Button className="mt-4" disabled={isFetching} onClick={() => fetchNextPage()}>
          Ältere Einträge
        </Button>
      )}
    </Page>
  );
}
