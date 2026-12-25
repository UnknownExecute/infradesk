import { Check, Plus, Search, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { CATEGORY_LABEL, COMPANY, TUNNEL_LABEL, placeName, siteList, tunnelName, WHOLE, fromTemplate, securityTemplate, type Check as Proof, SERVICE_LABEL, deviceType, serviceSoftware } from '@infradesk/model';
import { cableAt, deviceLabel, itemOf, personOf, portId, resolvePort, roomOf } from '@infradesk/model';
import { connectProblem } from '@infradesk/model';
import { connect, finishTask, showDevice, showItem, useStore } from '../model/store';
import type { Doc, Task } from '@infradesk/model';
import { tracePortOf } from '../plan/geometry';
import { TEMPLATE_OPTIONS } from '../views/security';
import { Button, Dialog, dueText, Field, IconButton, Segmented } from '../ui/kit';

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');

export function targetName(doc: Doc, id: string) {
  if (id === COMPANY) return WHOLE;
  const d = doc.devices.find((x) => x.id === id);
  return d ? deviceLabel(doc, d) : ([...doc.items, ...doc.services].find((i) => i.id === id)?.name ?? 'unbekannt');
}

/** Öffnet das Objekt, zu dem eine Wartung gehört. */
export function openTarget(id: string) {
  const { doc } = useStore.getState();
  if (doc.devices.some((d) => d.id === id)) return showDevice(id);
  if (doc.services.some((s) => s.id === id)) return useStore.setState({ serviceId: id });
  const item = doc.items.find((i) => i.id === id);
  if (item?.rack) useStore.setState({ view: 'rack', rackId: id, selection: undefined, traced: undefined });
  else if (item) showItem(id);
}

export function ConnectDialog({ from }: { from: string }) {
  const doc = useStore((s) => s.doc);
  const [query, setQuery] = useState('');
  const start = resolvePort(doc, from)!;
  const here = itemOf(doc, start.device);
  const close = () => useStore.setState({ connectFrom: undefined });
  const groups = useMemo(() => {
    const room = here && roomOf(doc, here);
    const q = norm(query);
    return doc.devices
      .map((device) => {
        const item = itemOf(doc, device);
        const itemRoom = item && roomOf(doc, item);
        return {
          device,
          where: [item?.name !== device.name && item?.name, item && placeName(doc, item)].filter(Boolean).join(', '),
          near: item && here ? (itemRoom === room ? 0 : 1e5) + Math.hypot(item.x - here.x, item.y - here.y) : 1e9,
          ports: deviceType(device.typeId).ports
            // Vom Schreibtisch aus steckt niemand hinten am Patchfeld
            .filter((p) => !(here?.kind === 'desk' && p.side === 'rear' && p.through))
            .filter((p) => !connectProblem(doc, from, portId(device.id, p.key))),
        };
      })
      .filter((g) => g.ports.length && norm(`${deviceLabel(doc, g.device)} ${g.where}`).includes(q))
      .sort((a, b) => a.near - b.near);
  }, [doc, from, here, query]);
  return (
    <Dialog title={`${start.device.name}${start.def.key === 'lan' ? '' : `, Port ${start.def.label}`} verbinden mit`} onClose={close} wide>
      <input autoFocus className="field mb-3" placeholder="Gerät, Dose oder Raum suchen" aria-label="Ziel suchen" value={query} onChange={(e) => setQuery(e.target.value)} />
      <ul className="divide-y divide-line">
        {groups.map(({ device, where, ports }) => (
          <li key={device.id} className="py-3">
            <div className="mb-1.5 text-sm">
              <b className="font-semibold">{deviceLabel(doc, device)}</b> <span className="text-soft">{where}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {ports.map((p) => (
                <button key={p.key} type="button" onClick={() => connect(from, portId(device.id, p.key))} className="min-h-8 min-w-9 rounded-md bg-sunk px-2 text-sm hover:bg-ink hover:text-panel">
                  {p.label}
                </button>
              ))}
            </div>
          </li>
        ))}
        {!groups.length && <li className="py-6 text-center text-soft">Kein freier, passender Port gefunden.</li>}
      </ul>
    </Dialog>
  );
}

export function SearchDialog() {
  const doc = useStore((s) => s.doc);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const close = () => useStore.setState({ searchOpen: false });
  const all = useMemo(() => {
    const people = doc.people.map((p) => {
      const desk = doc.items.find((i) => i.personId === p.id);
      return {
        id: p.id,
        title: p.name,
        info: [p.role, desk ? `${desk.name}, ${placeName(doc, desk) ?? ''}` : 'ohne Platz'].filter(Boolean).join(', '),
        hay: `${p.name} ${p.role} ${p.phone ?? ''}`,
        go: () =>
          desk
            ? showItem(desk.id, { editing: false, traced: tracePortOf(doc, desk), outageId: undefined })
            : useStore.setState({ view: 'people' }),
      };
    });
    const devices = doc.devices
      .filter((d) => !['blank', 'cable-guide'].includes(deviceType(d.typeId).category))
      .map((d) => {
        const t = deviceType(d.typeId);
        const item = itemOf(doc, d);
        return {
          id: d.id,
          title: d.name,
          info: [CATEGORY_LABEL[t.category], d.ip, personOf(doc, d)?.name ?? (item?.name !== d.name ? item?.name : undefined)].filter(Boolean).join(', '),
          hay: `${d.name} ${t.vendor} ${t.model} ${CATEGORY_LABEL[t.category]} ${d.ip ?? ''} ${d.mac ?? ''} ${d.serial ?? ''} ${d.note ?? ''}`,
          go: () => showDevice(d.id),
        };
      });
    const racks = doc.items
      .filter((i) => i.rack)
      .map((i) => ({ id: i.id, title: i.name, info: `Schrank, ${i.rack!.units} HE`, hay: `${i.name} schrank rack`, go: () => useStore.setState({ view: 'rack', rackId: i.id, selection: undefined, traced: undefined }) }));
    const services = doc.services.map((s) => ({
      id: s.id,
      title: s.name,
      info: [SERVICE_LABEL[s.kind], doc.devices.find((d) => d.id === s.deviceId)?.name, s.ip].filter(Boolean).join(', '),
      hay: `${s.name} ${SERVICE_LABEL[s.kind]} ${serviceSoftware(s)} ${s.ip ?? ''} ${s.url ?? ''} ${s.note ?? ''}`,
      go: () => useStore.setState({ view: 'services', serviceId: s.id }),
    }));
    const sites = siteList(doc).map((s) => ({
      id: s.id, title: s.name, info: ['Standort', s.address].filter(Boolean).join(', '), hay: `${s.name} standort ${s.address ?? ''} ${s.networks.join(' ')}`,
      go: () => useStore.setState({ view: 'sites', selection: { type: 'site', id: s.id } }),
    }));
    const tunnels = doc.tunnels.map((t) => ({
      id: t.id, title: tunnelName(doc, t), info: `Tunnel, ${TUNNEL_LABEL[t.type]}`, hay: `${tunnelName(doc, t)} tunnel vpn ${TUNNEL_LABEL[t.type]} ${t.note ?? ''}`,
      go: () => useStore.setState({ view: 'sites', selection: { type: 'tunnel', id: t.id } }),
    }));
    return [...people, ...sites, ...tunnels, ...racks, ...devices, ...services];
  }, [doc]);
  const hits = all.filter((x) => norm(query).split(/\s+/).every((w) => norm(x.hay).includes(w))).slice(0, 40);
  const pick = (i: number) => {
    const hit = hits[i];
    if (!hit) return;
    close();
    hit.go();
  };
  return (
    <Dialog title="Suchen" onClose={close}>
      <div className="relative mb-2">
        <Search size={17} className="absolute top-3 left-3 text-soft" aria-hidden />
        <input
          autoFocus
          className="field min-h-11 pl-9"
          placeholder="Person, Gerät, IP-Adresse oder Seriennummer"
          aria-label="Suchbegriff"
          value={query}
          onChange={(e) => (setQuery(e.target.value), setActive(0))}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') (e.preventDefault(), setActive((a) => Math.min(hits.length - 1, a + 1)));
            if (e.key === 'ArrowUp') (e.preventDefault(), setActive((a) => Math.max(0, a - 1)));
            // Ohne preventDefault drückt dieselbe Taste den ersten Knopf im Fenster, das sich öffnet
            if (e.key === 'Enter') (e.preventDefault(), pick(active));
          }}
        />
      </div>
      <ul>
        {hits.map((h, i) => (
          <li key={h.id}>
            <button type="button" ref={(el) => void (i === active && el?.scrollIntoView({ block: 'nearest' }))} onMouseEnter={() => setActive(i)} onClick={() => pick(i)} className={`w-full rounded-lg px-3 py-2 text-left ${i === active ? 'bg-sunk' : ''}`}>
              <span className="block font-medium">{h.title}</span>
              <span className="block text-sm text-soft">{h.info}</span>
            </button>
          </li>
        ))}
        {!hits.length && <li className="py-6 text-center text-soft">Nichts gefunden.</li>}
      </ul>
    </Dialog>
  );
}

export function TaskDialog({ id }: { id: string }) {
  const doc = useStore((s) => s.doc);
  const { update, endGesture, say } = useStore.getState();
  const task = doc.tasks.find((t) => t.id === id);
  const [note, setNote] = useState('');
  const [result, setResult] = useState<Proof['result']>('ok');
  const [step, setStep] = useState('');
  const close = () => useStore.setState({ taskId: undefined });
  if (!task) return null;
  const change = (fn: (t: Task) => void, tag?: string) => update((d) => fn(d.tasks.find((t) => t.id === id)!), tag);
  const controls = securityTemplate(task.template)?.controls;
  const open = task.steps.filter((s) => !s.done).length;
  return (
    <Dialog title="Wartung" onClose={close}>
      <div className="space-y-4" onBlur={endGesture}>
        <Field label="Aufgabe">
          <input className="field text-base font-semibold" value={task.title} onChange={(e) => change((t) => (t.title = e.target.value), `tt-${id}`)} />
        </Field>
        <p className="text-sm">
          {task.targetId === COMPANY ? (
            <span className="font-medium">{WHOLE}</span>
          ) : (
            <button type="button" className="font-medium underline underline-offset-4" onClick={() => (close(), openTarget(task.targetId))}>
              {targetName(doc, task.targetId)}
            </button>
          )}
          <span className="text-soft">
            , {dueText(task.due)}
            {controls && `, ISO 27001 Anhang A ${controls.join(', ')}`}
          </span>
        </p>
        <div className="grid grid-cols-2 gap-2.5">
          <Field label="Fällig am">
            <input type="date" className="field" value={task.due} onChange={(e) => e.target.value && change((t) => (t.due = e.target.value))} />
          </Field>
          <Field label="Wiederholen">
            <select className="field" value={task.everyMonths} onChange={(e) => change((t) => (t.everyMonths = Number(e.target.value)))}>
              <option value={0}>Nie</option>
              <option value={1}>Jeden Monat</option>
              <option value={3}>Alle 3 Monate</option>
              <option value={6}>Alle 6 Monate</option>
              <option value={12}>Jedes Jahr</option>
              <option value={24}>Alle 2 Jahre</option>
            </select>
          </Field>
        </div>
        <div>
          <div className="mb-1 flex min-h-9 items-center justify-between gap-3">
            <h3 className="text-sm font-semibold">Checkliste</h3>
            {!task.steps.length && (
              <select
                aria-label="Vorlage"
                className="field w-64"
                value=""
                onChange={(e) => change((t) => void Object.assign(t, fromTemplate(securityTemplate(e.target.value)!)))}
              >
                <option value="" disabled>
                  Vorlage übernehmen
                </option>
                {TEMPLATE_OPTIONS.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
            )}
          </div>
          <ul>
            {task.steps.map((s, i) => (
              <li key={i} className="flex items-center gap-1">
                <label className="flex min-h-10 flex-1 items-center gap-3">
                  <input type="checkbox" className="size-5 accent-ink" checked={s.done} onChange={(e) => change((t) => (t.steps[i]!.done = e.target.checked))} />
                  <span className={s.done ? 'text-soft line-through' : ''}>{s.text}</span>
                </label>
                <IconButton label={`${s.text} entfernen`} onClick={() => change((t) => void t.steps.splice(i, 1))}>
                  <Trash2 size={15} />
                </IconButton>
              </li>
            ))}
          </ul>
          <form
            className="mt-1 flex gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (!step.trim()) return;
              change((t) => void t.steps.push({ text: step.trim(), done: false }));
              setStep('');
            }}
          >
            <input className="field" aria-label="Neuer Schritt" placeholder="Schritt hinzufügen" value={step} onChange={(e) => setStep(e.target.value)} />
            <IconButton label="Schritt hinzufügen" type="submit">
              <Plus size={18} />
            </IconButton>
          </form>
        </div>
        <Segmented
          label="Ergebnis"
          value={result}
          onChange={setResult}
          options={[
            { id: 'ok', label: 'In Ordnung' },
            { id: 'issues', label: 'Mängel gefunden' },
          ]}
        />
        <Field label={result === 'ok' ? 'Notiz für den Verlauf' : 'Welche Mängel? Dafür entsteht eine Folgeaufgabe in zwei Wochen.'}>
          <textarea className="field" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button variant="danger" icon={<Trash2 size={16} />} onClick={() => (close(), update((d) => void (d.tasks = d.tasks.filter((t) => t.id !== id))))}>
            Löschen
          </Button>
          <Button
            variant="solid"
            icon={<Check size={17} />}
            disabled={result === 'issues' && !note.trim()}
            onClick={() => {
              if (useStore.getState().preview) return say('Das ist nur eine Vorschau. Entscheide zuerst über den Vorschlag.');
              finishTask(id, note, result);
              close();
              say(task.everyMonths ? 'Erledigt und im Verlauf eingetragen. Der nächste Termin steht.' : 'Erledigt und im Verlauf eingetragen.');
            }}
          >
            {open ? `Abschließen (${open} offen)` : 'Abschließen'}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

/** Freie Ports je Switch, für die Übersicht. */
export const usedPorts = (doc: Doc, deviceId: string, typeId: string) => {
  const ports = deviceType(typeId).ports;
  return { used: ports.filter((p) => cableAt(doc, portId(deviceId, p.key))).length, total: ports.length };
};
