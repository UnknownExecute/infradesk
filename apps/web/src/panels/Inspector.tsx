import { Cable as CableIcon, Copy, FlipHorizontal2, Plus, RotateCw, Trash2, Unplug, X, Zap } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { CABLE_COLORS, CATEGORY_LABEL, DEVICE_TYPES, deviceType, VLANS } from '@infradesk/model';
import { isGateway, lostServices, placeName, siteById, siteList, siteOfDevice } from '@infradesk/model';
import { GatewayLinks, SiteOutage, SitePanel, TunnelPanel, UplinkPanel } from '../sites/SitePanels';
import { addService, isHost, ServiceList } from '../views/services';
import { cableAt, deviceLabel, farEnd, itemOf, outage, personOf, portId, resolvePort, roomOf, splitPort } from '@infradesk/model';
import { today, uid } from '@infradesk/model';
import { addDevice, addHistory, addItem, addPerson, removeSelection, showDevice, useStore } from '../model/store';
import type { Cable, Device, Item, PortDef, Room } from '@infradesk/model';
import { Files } from './files';
import { FLOORS } from '../plan/shapes';
import { rotateItem } from '../plan/PlanView';
import { Button, dueText, dueTone, Field, formatDate, IconButton } from '../ui/kit';

const update = (fn: Parameters<ReturnType<typeof useStore.getState>['update']>[0], tag?: string) =>
  useStore.getState().update(fn, tag);

export const Section = ({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) => (
  <section className="border-t border-line px-4 py-3">
    <div className="mb-2 flex min-h-7 items-center justify-between">
      <h3 className="text-sm font-semibold">{title}</h3>
      {action}
    </div>
    {children}
  </section>
);

export function Shell({ kicker, title, onRename, children, footer }: { kicker: string; title: string; onRename?: (v: string) => void; children: ReactNode; footer?: ReactNode }) {
  return (
    <aside
      aria-label="Details"
      className="float absolute top-[68px] right-4 bottom-4 z-20 flex w-[340px] flex-col overflow-hidden max-[799px]:top-auto max-[799px]:right-2 max-[799px]:bottom-2 max-[799px]:left-2 max-[799px]:max-h-[42dvh] max-[799px]:w-auto"
    >
      <header className="flex items-start gap-2 px-4 pt-3 pb-3">
        <div className="min-w-0 flex-1">
          <div className="text-[13px] text-soft">{kicker}</div>
          {onRename ? (
            <input
              aria-label="Name"
              className="-ml-1.5 w-full rounded-md bg-transparent px-1.5 text-xl font-semibold hover:bg-sunk focus:bg-sunk"
              value={title}
              onChange={(e) => onRename(e.target.value)}
              onBlur={() => useStore.getState().endGesture()}
            />
          ) : (
            <h2 className="text-xl font-semibold">{title}</h2>
          )}
        </div>
        <IconButton label="Details schließen" onClick={() => useStore.setState({ selection: undefined, traced: undefined })}>
          <X size={18} />
        </IconButton>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      {footer && <footer className="flex flex-wrap gap-1 border-t border-line p-2">{footer}</footer>}
    </aside>
  );
}

export const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex items-baseline justify-between gap-4 py-1 text-sm">
    <dt className="shrink-0 text-soft">{label}</dt>
    <dd className="min-w-0 text-right break-words">{children}</dd>
  </div>
);

export const LinkButton = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <button type="button" onClick={onClick} className="text-right font-medium underline decoration-line underline-offset-4 hover:decoration-ink">
    {children}
  </button>
);

function PortRow({ device, def }: { device: Device; def: PortDef }) {
  const doc = useStore((s) => s.doc);
  const traced = useStore((s) => s.traced);
  const id = portId(device.id, def.key);
  const cable = cableAt(doc, id);
  const end = farEnd(doc, id);
  const pick = () => useStore.setState({ traced: id, outageId: undefined });
  return (
    <li className="flex min-h-9 items-center gap-2 text-sm">
      <span className="size-3 shrink-0 rounded-full border border-soft/40" style={{ background: cable?.color }} />
      <span className="w-16 shrink-0 text-soft">{def.key === 'lan' ? 'Netzwerk' : def.label}</span>
      {cable ? (
        <button type="button" onClick={pick} className={`min-w-0 flex-1 truncate rounded px-1 text-left hover:bg-sunk ${traced === id ? 'font-semibold' : ''}`}>
          {end ? `${deviceLabel(doc, end.device)}${end.def.key === 'lan' ? '' : `, Port ${end.def.label}`}` : 'Kabelende offen'}
        </button>
      ) : (
        <span className="flex-1 text-soft">frei</span>
      )}
      {cable ? (
        <IconButton label={`Kabel an ${def.label} abziehen`} className="size-8" onClick={() => removeSelection({ type: 'cable', id: cable.id })}>
          <Unplug size={15} />
        </IconButton>
      ) : (
        <Button className="min-h-8 px-2" onClick={() => useStore.setState({ connectFrom: id })}>
          Verbinden
        </Button>
      )}
    </li>
  );
}

function History({ targetId }: { targetId: string }) {
  const entries = useStore((s) => s.doc.history[targetId]);
  const [text, setText] = useState('');
  return (
    <Section title="Verlauf">
      <form
        className="mb-2 flex gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          addHistory(targetId, text.trim());
          setText('');
        }}
      >
        <input className="field" aria-label="Neuer Eintrag" placeholder="Was wurde gemacht?" value={text} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" disabled={!text.trim()}>
          Eintragen
        </Button>
      </form>
      <ol className="space-y-2">
        {entries?.map((h) => (
          <li key={h.id} className="text-sm">
            <span className="text-soft">
              {formatDate(h.date)}, {h.by}
            </span>
            <div>{h.text}</div>
          </li>
        ))}
        {!entries?.length && <li className="text-sm text-soft">Noch keine Einträge.</li>}
      </ol>
    </Section>
  );
}

export function Tasks({ targetId }: { targetId: string }) {
  const all = useStore((s) => s.doc.tasks);
  const tasks = all.filter((t) => t.targetId === targetId);
  const add = () => {
    const id = uid('t');
    update((d) => void d.tasks.push({ id, title: 'Neue Wartung', targetId, due: today(), everyMonths: 12, steps: [] }));
    useStore.setState({ taskId: id });
  };
  return (
    <Section
      title="Wartung"
      action={
        <Button variant="ghost" className="min-h-7 px-2" icon={<Plus size={15} />} onClick={add}>
          Planen
        </Button>
      }
    >
      {tasks.map((t) => {
        const tone = dueTone(t.due);
        return (
          <button key={t.id} type="button" onClick={() => useStore.setState({ taskId: t.id })} className="mb-1 block w-full rounded-lg bg-sunk px-3 py-2 text-left text-sm hover:ring-2 hover:ring-ink">
            <span className="block font-medium">{t.title}</span>
            <span className={tone === 'bad' ? 'text-bad' : tone === 'warn' ? 'text-warn' : 'text-soft'}>{dueText(t.due)}</span>
          </button>
        );
      })}
      {!tasks.length && <p className="text-sm text-soft">Nichts geplant.</p>}
    </Section>
  );
}

function DevicePanel({ device }: { device: Device }) {
  const doc = useStore((s) => s.doc);
  const outageId = useStore((s) => s.outageId);
  const type = deviceType(device.typeId);
  const item = itemOf(doc, device);
  const field = (key: 'ip' | 'mac' | 'serial' | 'firmware' | 'bought' | 'note' | 'name', value: string) =>
    update((d) => {
      const x = d.devices.find((y) => y.id === device.id)!;
      if (key === 'name') x.name = value;
      else x[key] = value || undefined;
    }, `f-${key}-${device.id}`);
  const lost = outageId === device.id ? [...outage(doc, device.id)] : [];
  const people = new Set(lost.map((id) => personOf(doc, doc.devices.find((d) => d.id === id)!)?.name).filter(Boolean));
  const ports = type.ports.filter((p) => p.side === 'front' || !p.through);
  const active = ['switch', 'router', 'firewall'].includes(type.category) || doc.services.some((s) => s.deviceId === device.id);
  const down = outageId === device.id ? lostServices(doc, new Set([device.id, ...lost])) : new Set<string>();
  return (
    <Shell
      kicker={`${CATEGORY_LABEL[type.category]}, ${type.vendor === 'Standard' ? '' : `${type.vendor} `}${type.model}`}
      title={device.name}
      onRename={(v) => field('name', v)}
      footer={
        <>
          {active && (
            <Button variant="ghost" icon={<Zap size={16} />} aria-pressed={outageId === device.id} onClick={() => useStore.setState({ outageId: outageId === device.id ? undefined : device.id, traced: undefined })}>
              {outageId === device.id ? 'Ausfall beenden' : 'Ausfall durchspielen'}
            </Button>
          )}
          <Button variant="danger" icon={<Trash2 size={16} />} onClick={() => removeSelection({ type: 'device', id: device.id })}>
            Entfernen
          </Button>
        </>
      }
    >
      {outageId === device.id && (
        <div className="mx-4 mb-3 rounded-lg bg-bad/10 p-3 text-sm" role="status">
          <b>
            {people.size} {people.size === 1 ? 'Person' : 'Personen'} und {lost.length} Geräte wären offline.
          </b>
          <ul className="mt-1 max-h-36 overflow-y-auto">
            {lost.map((id) => (
              <li key={id}>{deviceLabel(doc, doc.devices.find((d) => d.id === id)!)}</li>
            ))}
          </ul>
          {down.size > 0 && (
            <p className="mt-2">
              <b>Diese Dienste gehen nicht:</b> {doc.services.filter((s) => down.has(s.id)).map((s) => s.name).join(', ')}
            </p>
          )}
          <button type="button" className="mt-2 font-semibold underline underline-offset-4" onClick={() => useStore.setState({ view: 'plan', siteId: siteOfDevice(doc, device) })}>
            Im Raumplan ansehen
          </button>
        </div>
      )}
      {isGateway(device) && siteList(doc).length > 1 && <SiteOutage id={device.id} />}
      <dl className="px-4 pb-3">
        <Row label="Steht in">
          {item ? (
            <LinkButton onClick={() => showDevice(device.id)}>
              {item.name}
              {device.unit !== undefined && `, HE ${device.unit}`}
            </LinkButton>
          ) : (
            'unbekannt'
          )}
        </Row>
        {item && <Row label="Raum">{placeName(doc, item) ?? 'außerhalb'}</Row>}
      </dl>
      {isGateway(device) && <GatewayLinks device={device} />}
      {ports.length > 0 && (
        <Section title={`Anschlüsse (${ports.filter((p) => cableAt(doc, portId(device.id, p.key))).length} von ${ports.length} belegt)`}>
          <ul>
            {ports.map((p) => (
              <PortRow key={p.key} device={device} def={p} />
            ))}
          </ul>
        </Section>
      )}
      <Section title="Dokumentation">
        <div className="grid grid-cols-2 gap-2.5" onBlur={() => useStore.getState().endGesture()}>
          <Field label="IP-Adresse">
            <input className="field" value={device.ip ?? ''} onChange={(e) => field('ip', e.target.value)} />
          </Field>
          <Field label="Gekauft am">
            <input type="date" className="field" value={device.bought ?? ''} onChange={(e) => field('bought', e.target.value)} />
          </Field>
          <Field label="MAC-Adresse">
            <input className="field" value={device.mac ?? ''} onChange={(e) => field('mac', e.target.value)} />
          </Field>
          <Field label="Seriennummer">
            <input className="field" value={device.serial ?? ''} onChange={(e) => field('serial', e.target.value)} />
          </Field>
          <div className="col-span-2">
            <Field label="Firmware">
              <input className="field" value={device.firmware ?? ''} onChange={(e) => field('firmware', e.target.value)} />
            </Field>
          </div>
          <div className="col-span-2">
            <Field label="Notizen">
              <textarea className="field" rows={3} value={device.note ?? ''} onChange={(e) => field('note', e.target.value)} />
            </Field>
          </div>
        </div>
      </Section>
      {(isHost(device) || doc.services.some((s) => s.deviceId === device.id)) && (
        <Section
          title="Dienste"
          action={
            <Button variant="ghost" className="min-h-7 px-2" icon={<Plus size={15} />} onClick={() => addService(device.id)}>
              Anlegen
            </Button>
          }
        >
          <ServiceList deviceId={device.id} compact />
        </Section>
      )}
      <Files targetId={device.id} />
      <Tasks targetId={device.id} />
      <History targetId={device.id} />
    </Shell>
  );
}

const DESK_TYPES = DEVICE_TYPES.filter((t) => ['pc', 'laptop', 'phone', 'printer', 'tv'].includes(t.category));
const KIND: Record<Item['kind'], string> = {
  desk: 'Schreibtisch', outlet: 'Netzwerkdose', ap: 'Access Point', printer: 'Drucker', rack: 'Schrank', table: 'Tisch', sofa: 'Sofa', plant: 'Pflanze', cabinet: 'Regal', kitchen: 'Küche', tv: 'Display', gateway: 'Firewall oder Router',
};

function ItemPanel({ item }: { item: Item }) {
  const doc = useStore((s) => s.doc);
  const editing = useStore((s) => s.editing);
  const view = useStore((s) => s.view);
  const person = doc.people.find((p) => p.id === item.personId);
  const devices = doc.devices.filter((d) => d.itemId === item.id);
  const tech = !['table', 'sofa', 'plant', 'cabinet', 'kitchen'].includes(item.kind);
  /** Steht nur ein Gerät für das Möbel, etwa beim Drucker, gehört alles zum Gerät */
  const own = item.rack || item.kind === 'desk' || !devices[0] ? item.id : devices[0].id;
  const change = (fn: (i: Item) => void, tag?: string) => update((d) => fn(d.items.find((i) => i.id === item.id)!), tag);
  const assign = (value: string) => {
    if (value === 'new') {
      const p = addPerson({ name: 'Neue Person', role: '' });
      change((i) => (i.personId = p.id));
      return;
    }
    update((d) => {
      // Eine Person sitzt an genau einem Platz
      if (value) d.items.forEach((i) => i.personId === value && delete i.personId);
      const it = d.items.find((i) => i.id === item.id)!;
      if (value) it.personId = value;
      else delete it.personId;
    });
  };
  const duplicate = () => {
    const { id: _id, personId: _p, ...rest } = item;
    const own = item.kind === 'outlet' ? 'outlet-2' : ['ap', 'printer', 'tv', 'gateway'].includes(item.kind) ? devices[0]?.typeId : undefined;
    addItem({ ...rest, name: `${item.name} Kopie`, x: item.x + (item.rot % 180 ? item.h : item.w) + 20 }, own);
  };
  return (
    <Shell
      kicker={person ? `${KIND[item.kind]} ${item.name}` : `${KIND[item.kind]}${roomOf(doc, item) ? `, ${roomOf(doc, item)!.name}` : ''}`}
      title={person?.name ?? item.name}
      onRename={(v) =>
        person
          ? update((d) => void (d.people.find((p) => p.id === person.id)!.name = v), `pn-${person.id}`)
          : update((d) => {
              const it = d.items.find((i) => i.id === item.id)!;
              const single = d.devices.filter((x) => x.itemId === item.id);
              if (single.length === 1 && single[0]!.name === it.name) single[0]!.name = v;
              it.name = v;
            }, `in-${item.id}`)
      }
      footer={
        editing && (
          <>
            <Button variant="ghost" icon={<RotateCw size={16} />} onClick={() => rotateItem(item.id)}>
              Drehen
            </Button>
            <Button variant="ghost" icon={<Copy size={16} />} onClick={duplicate}>
              Kopieren
            </Button>
            <Button variant="danger" icon={<Trash2 size={16} />} onClick={() => removeSelection({ type: 'item', id: item.id })}>
              Löschen
            </Button>
          </>
        )
      }
    >
      {item.kind === 'desk' && (
        <div className="space-y-2.5 px-4 pb-4">
          {person && <p className="text-sm text-soft">{[person.role, person.phone].filter(Boolean).join(', ')}</p>}
          <Field label="Wer sitzt hier?">
            <select className="field" value={item.personId ?? ''} onChange={(e) => assign(e.target.value)}>
              <option value="">Niemand</option>
              {doc.people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
              <option value="new">Neue Person anlegen …</option>
            </select>
          </Field>
        </div>
      )}
      {item.rack && (
        <div className="space-y-3 px-4 pb-4">
          {view !== 'rack' && (
            <Button variant="solid" className="w-full" onClick={() => useStore.setState({ view: 'rack', rackId: item.id, selection: undefined })}>
              Schrank öffnen
            </Button>
          )}
          <Field label="Höheneinheiten">
            <select
              className="field"
              value={item.rack.units}
              onChange={(e) => {
                const units = Number(e.target.value);
                const top = Math.max(0, ...devices.map((d) => (d.unit ?? 0) + deviceType(d.typeId).units - 1));
                if (units < top) return useStore.getState().say(`Das oberste Gerät sitzt auf HE ${top}.`);
                change((i) => (i.rack!.units = units));
              }}
            >
              {[6, 9, 12, 15, 18, 22, 24, 32, 42].map((u) => (
                <option key={u} value={u}>
                  {u} HE
                </option>
              ))}
            </select>
          </Field>
        </div>
      )}
      {!item.rack &&
        tech &&
        devices.map((d) => {
          const type = deviceType(d.typeId);
          return (
            <Section
              key={d.id}
              title={d.name === item.name ? 'Anschlüsse' : d.name}
              action={
                <Button variant="ghost" className="min-h-7 px-2" onClick={() => useStore.setState({ selection: { type: 'device', id: d.id } })}>
                  Details
                </Button>
              }
            >
              {(d.ip || d.name !== item.name) && <p className="-mt-1 mb-1 text-sm text-soft">{[CATEGORY_LABEL[type.category], d.ip].filter(Boolean).join(', ')}</p>}
              <ul>
                {type.ports
                  .filter((p) => type.category === 'outlet' || p.side === 'front' || !p.through)
                  .map((p) => (
                    <PortRow key={p.key} device={d} def={p} />
                  ))}
              </ul>
            </Section>
          );
        })}
      {item.kind === 'desk' && (
        <Section title="Gerät hinzufügen">
          <div className="flex flex-wrap gap-1.5">
            {DESK_TYPES.map((t) => (
              <Button
                key={t.id}
                className="min-h-8 px-2.5"
                onClick={() => {
                  addDevice(t.id, item.id);
                  useStore.setState({ selection: { type: 'item', id: item.id } });
                }}
              >
                {CATEGORY_LABEL[t.category]}
              </Button>
            ))}
          </div>
        </Section>
      )}
      {tech && <Files targetId={own} />}
      {tech && item.kind !== 'desk' && <Tasks targetId={own} />}
      {tech && <History targetId={item.id} />}
      {editing && !tech && (
        <Section title="Größe in Zentimetern">
          <div className="grid grid-cols-2 gap-2.5">
            {(['w', 'h'] as const).map((k) => (
              <Field key={k} label={k === 'w' ? 'Breite' : 'Tiefe'}>
                <input type="number" min={20} max={1000} step={5} className="field" value={item[k]} onChange={(e) => change((i) => (i[k] = Math.min(1000, Math.max(20, Number(e.target.value) || 20))), `sz-${item.id}`)} />
              </Field>
            ))}
          </div>
        </Section>
      )}
    </Shell>
  );
}

function PortPanel({ id }: { id: string }) {
  const doc = useStore((s) => s.doc);
  const ref = resolvePort(doc, id);
  if (!ref) return null;
  const cable = cableAt(doc, id);
  const end = farEnd(doc, id);
  const isSwitch = deviceType(ref.device.typeId).category === 'switch';
  return (
    <Shell kicker={ref.device.name} title={ref.def.key === 'lan' ? 'Netzwerkanschluss' : `Port ${ref.def.label}`}>
      <dl className="px-4 pb-3">
        <Row label="Anschluss">{ref.def.kind === 'sfp' ? 'SFP' : ref.def.poe ? 'RJ45 mit PoE+' : 'RJ45'}</Row>
        <Row label="Am anderen Ende">{end ? <LinkButton onClick={() => showDevice(end.device.id, id === end.id ? undefined : end.id)}>{deviceLabel(doc, end.device)}</LinkButton> : cable ? 'offenes Ende' : 'nichts angeschlossen'}</Row>
        <Row label="Gerät">
          <LinkButton onClick={() => useStore.setState({ selection: { type: 'device', id: ref.device.id } })}>{ref.device.name} öffnen</LinkButton>
        </Row>
      </dl>
      {isSwitch && (
        <Section title="VLAN">
          <select
            className="field"
            aria-label="VLAN"
            value={doc.vlans[id] ?? ''}
            onChange={(e) =>
              update((d) => {
                if (e.target.value) d.vlans[id] = Number(e.target.value);
                else delete d.vlans[id];
              })
            }
          >
            <option value="">Nicht festgelegt</option>
            {VLANS.map((v) => (
              <option key={v.id} value={v.id}>
                {v.id} {v.name}
              </option>
            ))}
          </select>
        </Section>
      )}
      {cable ? (
        <CableFields cable={cable} />
      ) : (
        <div className="border-t border-line p-4">
          <Button variant="solid" className="w-full" icon={<CableIcon size={16} />} onClick={() => useStore.setState({ connectFrom: id })}>
            Kabel anschließen
          </Button>
        </div>
      )}
    </Shell>
  );
}

function CableFields({ cable }: { cable: Cable }) {
  const change = (fn: (c: Cable) => void, tag?: string) => update((d) => fn(d.cables.find((c) => c.id === cable.id)!), tag);
  return (
    <Section title="Kabel">
      <div className="mb-3 flex gap-2">
        {CABLE_COLORS.map((c) => (
          <button key={c.id} type="button" aria-label={c.name} title={c.name} aria-pressed={cable.color === c.id} onClick={() => change((x) => (x.color = c.id))} className="size-8 rounded-full" style={{ background: c.id, boxShadow: cable.color === c.id ? '0 0 0 2px var(--panel), 0 0 0 4px var(--ink)' : undefined }} />
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2.5" onBlur={() => useStore.getState().endGesture()}>
        <Field label="Typ">
          <select className="field" value={cable.type} onChange={(e) => change((c) => (c.type = e.target.value as Cable['type']))}>
            {['Cat6a', 'Cat7', 'LWL', 'DAC'].map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </Field>
        <Field label="Länge in Metern">
          <input type="number" min={0} step={0.5} className="field" value={cable.length ?? ''} onChange={(e) => change((c) => (c.length = e.target.value === '' ? undefined : Math.max(0, Number(e.target.value))), `cl-${cable.id}`)} />
        </Field>
        <div className="col-span-2">
          <Field label="Beschriftung am Kabel">
            <input className="field" value={cable.label ?? ''} onChange={(e) => change((c) => (c.label = e.target.value || undefined), `cb-${cable.id}`)} />
          </Field>
        </div>
      </div>
      <Button variant="danger" className="mt-3" icon={<Unplug size={16} />} onClick={() => removeSelection({ type: 'cable', id: cable.id })}>
        Kabel abziehen
      </Button>
    </Section>
  );
}

export function Inspector() {
  const doc = useStore((s) => s.doc);
  const sel = useStore((s) => s.selection);
  if (!sel) return null;
  switch (sel.type) {
    case 'item': {
      const item = doc.items.find((i) => i.id === sel.id);
      return item ? <ItemPanel key={item.id} item={item} /> : null;
    }
    case 'device': {
      const device = doc.devices.find((d) => d.id === sel.id);
      return device ? <DevicePanel key={device.id} device={device} /> : null;
    }
    case 'site': {
      const site = siteById(doc, sel.id);
      return site ? <SitePanel key={site.id} site={site} /> : null;
    }
    case 'tunnel': {
      const tunnel = doc.tunnels.find((t) => t.id === sel.id);
      return tunnel ? <TunnelPanel key={tunnel.id} tunnel={tunnel} /> : null;
    }
    case 'uplink': {
      const uplink = doc.uplinks.find((u) => u.id === sel.id);
      return uplink ? <UplinkPanel key={uplink.id} uplink={uplink} /> : null;
    }
    case 'port':
      return <PortPanel key={sel.id} id={sel.id} />;
    case 'cable': {
      const cable = doc.cables.find((c) => c.id === sel.id);
      if (!cable) return null;
      const name = (id: string) => {
        const p = resolvePort(doc, id);
        return p ? `${deviceLabel(doc, p.device)}, ${p.def.key === 'lan' ? 'Netzwerk' : `Port ${p.def.label}`}` : splitPort(id)[0];
      };
      return (
        <Shell kicker="Verbindung" title={cable.label ?? `${cable.type}-Kabel`}>
          <dl className="px-4 pb-3">
            <Row label="Von">{name(cable.a)}</Row>
            <Row label="Nach">{name(cable.b)}</Row>
          </dl>
          <CableFields cable={cable} />
        </Shell>
      );
    }
    case 'room': {
      const room = doc.rooms.find((r) => r.id === sel.id);
      if (!room) return null;
      const change = (fn: (r: Room) => void, tag?: string) => update((d) => fn(d.rooms.find((r) => r.id === room.id)!), tag);
      return (
        <Shell
          kicker={`Raum, ${((room.w * room.h) / 10000).toFixed(1).replace('.', ',')} m²`}
          title={room.name}
          onRename={(v) => change((r) => (r.name = v), `rn-${room.id}`)}
          footer={
            <Button variant="danger" icon={<Trash2 size={16} />} onClick={() => removeSelection(sel)}>
              Raum löschen
            </Button>
          }
        >
          <div className="grid grid-cols-2 gap-2.5 px-4 pb-4">
            {(['w', 'h'] as const).map((k) => (
              <Field key={k} label={k === 'w' ? 'Breite in cm' : 'Tiefe in cm'}>
                <input type="number" min={80} max={5000} step={10} className="field" value={room[k]} onChange={(e) => change((r) => (r[k] = Math.min(5000, Math.max(80, Number(e.target.value) || 80))), `rs-${room.id}`)} />
              </Field>
            ))}
            <div className="col-span-2">
              <span className="mb-1 block text-[13px] text-soft">Boden</span>
              <div className="grid grid-cols-4 gap-1.5">
                {FLOORS.map((f) => (
                  <button key={f.id} type="button" aria-pressed={room.floor === f.id} onClick={() => change((r) => (r.floor = f.id))} className={`rounded-lg border p-1 text-[13px] ${room.floor === f.id ? 'border-ink ring-1 ring-ink' : 'border-line'}`}>
                    <svg viewBox="0 0 80 40" className="mb-1 w-full rounded" aria-hidden>
                      <rect width="80" height="40" fill={`url(#${f.id})`} />
                    </svg>
                    {f.name}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <p className="px-4 pb-4 text-sm text-soft">Ziehe den Raum, um ihn zu verschieben, oder die Griffe am Rand, um die Größe zu ändern.</p>
        </Shell>
      );
    }
    case 'opening': {
      const o = doc.openings.find((x) => x.id === sel.id);
      if (!o) return null;
      return (
        <Shell
          kicker="Öffnung"
          title={o.kind === 'door' ? 'Tür' : 'Fenster'}
          footer={
            <>
              {o.kind === 'door' && (
                <Button variant="ghost" icon={<FlipHorizontal2 size={16} />} onClick={() => update((d) => { const x = d.openings.find((y) => y.id === o.id)!; x.flip = ((x.flip + 1) % 4) as typeof x.flip; })}>
                  Anschlag wechseln
                </Button>
              )}
              <Button variant="danger" icon={<Trash2 size={16} />} onClick={() => removeSelection(sel)}>
                Löschen
              </Button>
            </>
          }
        >
          <div className="px-4 pb-4">
            <Field label="Breite in cm">
              <input type="number" min={50} max={600} step={5} className="field" value={o.len} onChange={(e) => update((d) => void (d.openings.find((x) => x.id === o.id)!.len = Math.min(600, Math.max(50, Number(e.target.value) || 50))), `ol-${o.id}`)} />
            </Field>
          </div>
        </Shell>
      );
    }
    default:
      return null;
  }
}
