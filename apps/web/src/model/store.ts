import { create } from 'zustand';
import {
  cableAt, deviceType, docProblems, emptyDoc, freeAt, fromEntities, parseEntity, portId, resolvePort, toEntities,
  MAIN, completeTask, connectProblem, siteIdOf, newCable, nextName, remove, today, uid,
  type Check, type Device, type Doc, type HistoryEntry, type Item, type Opening, type Person, type Room,
} from '@infradesk/model';

export type View = 'sites' | 'plan' | 'rack' | 'services' | 'cables' | 'devices' | 'people' | 'maintenance' | 'docs' | 'log';
export type SelType = 'item' | 'device' | 'port' | 'cable' | 'room' | 'opening' | 'person' | 'service' | 'site' | 'tunnel' | 'uplink' | 'file';
export interface Selection {
  type: SelType;
  id: string;
}
export type Layer = 'cables' | 'names' | 'wifi' | 'service' | 'links';
export type SitesMode = 'schema' | 'map';

const SITES_MODE = 'infradesk.sites';

/** Prüft eine Sicherungsdatei. Liefert nur Pläne, die der Server auch annimmt. */
export function parseDoc(raw: unknown): Doc | undefined {
  try {
    const d = raw as Doc;
    if (d.version !== 1) return undefined;
    const entities = toEntities({ ...d, history: d.history ?? {}, vlans: d.vlans ?? {}, services: d.services ?? [], sites: d.sites ?? [], tunnels: d.tunnels ?? [], uplinks: d.uplinks ?? [], files: d.files ?? [] });
    const doc = fromEntities(entities.map((e) => ({ ...e, data: parseEntity(e.kind, e.id, e.data) })));
    return docProblems(doc).length ? undefined : doc;
  } catch {
    return undefined;
  }
}

/** Vorschlag, der gerade im Plan gezeigt wird. Der Plan ist so lange nicht änderbar. */
export interface Preview {
  id: string;
  rev: number;
  /** Der gespeicherte Plan, zu dem die Vorschau zurückkehrt */
  before: Doc;
  /** Neue und geänderte Räume, Möbel, Geräte, Kabel */
  marks: Map<string, 'new' | 'changed'>;
}

export type DevicesTab = 'plan' | 'network' | 'connections';

interface State {
  /** Name der Person, die gerade arbeitet */
  userName: string;
  /** Darf Kunden, Benutzer und KI-Zugriff verwalten */
  admin: boolean;
  /** Darf diesen Kunden nur ansehen */
  readOnly: boolean;
  doc: Doc;
  past: Doc[];
  future: Doc[];
  tag?: string;
  view: View;
  devicesTab: DevicesTab;
  /** Standort, dessen Raumplan offen ist */
  siteId: string;
  sitesMode: SitesMode;
  /** Standort, zu dem die Karte einmal fährt */
  mapFocus?: string;
  rackId?: string;
  selection?: Selection;
  /** Port, dessen Kabelweg hervorgehoben ist */
  traced?: string;
  editing: boolean;
  layers: Record<Layer, boolean>;
  outageId?: string;
  connectFrom?: string;
  cableColor: string;
  searchOpen: boolean;
  taskId?: string;
  serviceId?: string;
  fileId?: string;
  preview?: Preview;
  toast?: { text: string; key: number };

  /** Ändert das Dokument. Aufrufe mit gleichem `tag` werden zu einem Rückgängig-Schritt. */
  update: (fn: (doc: Doc) => void, tag?: string) => void;
  endGesture: () => void;
  undo: () => void;
  redo: () => void;
  /** Ersetzt den Plan durch einen anderen. Lässt sich rückgängig machen. */
  replaceDoc: (doc: Doc) => void;
  showPreview: (doc: Doc, preview: Preview) => void;
  endPreview: () => void;
  /** Zeigt den Stand des Servers. `keepView` bleibt an derselben Stelle im Plan. */
  loadDoc: (doc: Doc, keepView: boolean) => void;
  set: (patch: Partial<State>) => void;
  select: (selection?: Selection) => void;
  traceFrom: (port?: string) => void;
  openRack: (rackId: string) => void;
  /** Zeigt die Standorte und merkt sich die gewählte Ansicht. */
  showSites: (mode: SitesMode, focus?: string) => void;
  say: (text: string) => void;
}

/** Vorschau oder nur Leserecht: Der Plan ist gerade nicht änderbar. */
export const locked = () => useStore.getState().readOnly || !!useStore.getState().preview;
export const sayLocked = () => {
  const { readOnly, say } = useStore.getState();
  say(readOnly ? 'Du darfst diesen Kunden nur ansehen.' : 'Das ist nur eine Vorschau. Entscheide zuerst über den Vorschlag.');
};
const blocked = (): Partial<State> => {
  queueMicrotask(sayLocked);
  return {};
};

export const useStore = create<State>()((set, get) => ({
  userName: '',
  admin: false,
  devicesTab: 'plan',
  readOnly: false,
  doc: emptyDoc(),
  past: [],
  future: [],
  view: 'plan',
  siteId: MAIN,
  sitesMode: localStorage.getItem(SITES_MODE) === 'map' ? 'map' : 'schema',
  editing: false,
  layers: { cables: true, names: true, wifi: false, service: true, links: true },
  cableColor: '#2f7de1',
  searchOpen: false,

  update: (fn, tag) =>
    set((s) => {
      if (s.preview || s.readOnly) return blocked();
      const doc = structuredClone(s.doc);
      fn(doc);
      const joined = tag !== undefined && tag === s.tag;
      return { doc, past: joined ? s.past : [...s.past.slice(-79), s.doc], future: [], tag };
    }),
  endGesture: () => set({ tag: undefined }),
  undo: () =>
    set((s) => {
      const doc = s.past.at(-1);
      if (!doc || s.preview) return s;
      return { ...clean(s, doc), past: s.past.slice(0, -1), future: [s.doc, ...s.future] };
    }),
  redo: () =>
    set((s) => {
      const doc = s.future[0];
      if (!doc || s.preview) return s;
      return { ...clean(s, doc), past: [...s.past, s.doc], future: s.future.slice(1) };
    }),
  replaceDoc: (doc) =>
    set((s) =>
      s.preview || s.readOnly
        ? blocked()
        : {
            doc,
            past: [...s.past, s.doc],
            future: [],
            view: 'plan',
            siteId: MAIN,
            rackId: undefined,
            selection: undefined,
            traced: undefined,
            outageId: undefined,
          },
    ),
  showPreview: (doc, preview) => set((s) => ({ ...clean(s, doc), preview, editing: false, taskId: undefined, connectFrom: undefined })),
  endPreview: () => set((s) => (s.preview ? { ...clean(s, s.preview.before), preview: undefined } : s)),
  loadDoc: (doc, keepView) =>
    set((s) => ({
      ...(keepView
        ? { ...clean(s, doc), taskId: doc.tasks.some((t) => t.id === s.taskId) ? s.taskId : undefined }
        : {
            doc, tag: undefined, view: 'plan', siteId: MAIN, rackId: undefined, selection: undefined, traced: undefined,
            outageId: undefined, connectFrom: undefined, taskId: undefined, serviceId: undefined, fileId: undefined, editing: doc.rooms.length === 0 && !s.readOnly,
          }),
      past: [],
      future: [],
      preview: undefined,
    })),
  set: (patch) => set(patch),
  select: (selection) => set((s) => ({ selection: (s.preview || s.readOnly) && !exists(s.doc, selection) ? undefined : selection })),
  traceFrom: (traced) => set({ traced, outageId: undefined }),
  openRack: (rackId) => set({ view: 'rack', rackId }),
  showSites: (sitesMode, mapFocus) => {
    localStorage.setItem(SITES_MODE, sitesMode);
    set({ view: 'sites', sitesMode, mapFocus });
  },
  say: (text) => {
    const key = Date.now();
    set({ toast: { text, key } });
    setTimeout(() => get().toast?.key === key && set({ toast: undefined }), 3500);
  },
}));

const exists = (doc: Doc, sel?: Selection) => {
  if (!sel) return false;
  // Den ersten Standort gibt es immer
  if (sel.type === 'site' && sel.id === MAIN) return true;
  const list = { site: doc.sites, tunnel: doc.tunnels, uplink: doc.uplinks, item: doc.items, device: doc.devices, cable: doc.cables, room: doc.rooms, opening: doc.openings, person: doc.people, service: doc.services, file: doc.files };
  return sel.type === 'port'
    ? !!resolvePort(doc, sel.id)
    : (list[sel.type] as { id: string }[]).some((x) => x.id === sel.id);
};

/** Entfernt Verweise auf Dinge, die es nach Rückgängig oder Löschen nicht mehr gibt. */
function clean(s: State, doc: Doc): Partial<State> {
  const rackGone = s.rackId && !doc.items.some((i) => i.id === s.rackId);
  return {
    doc,
    tag: undefined,
    selection: exists(doc, s.selection) ? s.selection : undefined,
    traced: s.traced && resolvePort(doc, s.traced) ? s.traced : undefined,
    siteId: doc.sites.some((x) => x.id === s.siteId) ? s.siteId : MAIN,
    outageId: [...doc.devices, ...doc.tunnels, ...doc.uplinks].some((d) => d.id === s.outageId) ? s.outageId : undefined,
    connectFrom: s.connectFrom && resolvePort(doc, s.connectFrom) ? s.connectFrom : undefined,
    serviceId: doc.services.some((x) => x.id === s.serviceId) ? s.serviceId : undefined,
    fileId: doc.files.some((x) => x.id === s.fileId) ? s.fileId : undefined,
    ...(rackGone ? { rackId: undefined, view: 'plan' as const } : {}),
  };
}

/* ---------- Fachliche Aktionen ---------- */

const st = () => useStore.getState();

/** Neues landet am Standort, dessen Plan offen ist */
const here = () => (st().siteId === MAIN ? {} : { siteId: st().siteId });

export function removeSelection(sel: Selection) {
  if (sel.type === 'port') return;
  const { type, id } = sel;
  st().update((doc) => remove(doc, type, id));
  useStore.setState((s) => clean(s, s.doc));
}

export const addRoom = (room: Omit<Room, 'id'>) => {
  const r = { ...room, ...here(), id: uid('r') };
  st().update((d) => void d.rooms.push(r));
  st().select({ type: 'room', id: r.id });
};
export const addOpening = (o: Omit<Opening, 'id'>) => {
  const n = { ...o, ...here(), id: uid('o') };
  st().update((d) => void d.openings.push(n));
  st().select({ type: 'opening', id: n.id });
};
export const addItem = (item: Omit<Item, 'id'>, typeId?: string) => {
  const n = { ...item, ...here(), id: uid('i') };
  st().update((d) => {
    d.items.push(n);
    if (typeId) d.devices.push({ id: uid('d'), typeId, name: n.name, itemId: n.id });
  });
  st().select({ type: 'item', id: n.id });
};
export const addPerson = (p: Omit<Person, 'id'>) => {
  const n = { ...p, id: uid('p') };
  st().update((d) => void d.people.push(n));
  return n;
};

export function addDevice(typeId: string, itemId: string, unit?: number): Device | undefined {
  const { doc, update, select } = st();
  if (unit !== undefined && !freeAt(doc, itemId, unit, deviceType(typeId).units)) return undefined;
  const device: Device = { id: uid('d'), typeId, name: nextName(doc, typeId), itemId, unit };
  update((d) => void d.devices.push(device));
  select({ type: 'device', id: device.id });
  return device;
}

export function connect(a: string, b: string, tag?: string): boolean {
  const { doc, update, say, cableColor } = st();
  const problem = connectProblem(doc, a, b);
  if (problem) {
    say(problem);
    return false;
  }
  const cable = newCable(doc, a, b, cableColor);
  update((d) => void d.cables.push(cable), tag);
  if (locked()) return false;
  useStore.setState({ selection: { type: 'port', id: a }, traced: a, outageId: undefined, connectFrom: undefined });
  return true;
}

export function addHistory(targetId: string, text: string) {
  const entry: HistoryEntry = { id: uid('h'), date: today(), text, by: st().userName };
  st().update((d) => {
    (d.history[targetId] ??= []).unshift(entry);
  });
}

export const finishTask = (taskId: string, note: string, result: Check['result']) => st().update((doc) => completeTask(doc, taskId, st().userName, note, { result }));

export const startEmpty = () => {
  st().replaceDoc({ ...emptyDoc(), company: st().doc.company });
  useStore.setState({ editing: true });
};

/** Springt dorthin, wo ein Gerät steht. */
export function showDevice(deviceId: string, port?: string) {
  const { doc } = st();
  const device = doc.devices.find((d) => d.id === deviceId);
  if (!device) return;
  const item = doc.items.find((i) => i.id === device.itemId);
  const first = deviceType(device.typeId).ports.find((p) => cableAt(doc, portId(device.id, p.key)));
  useStore.setState({
    view: item?.rack ? 'rack' : 'plan',
    siteId: siteIdOf(item),
    ...(item?.rack ? { rackId: item.id } : {}),
    selection: port ? { type: 'port', id: port } : { type: 'device', id: device.id },
    ...(port ? { traced: port } : item?.rack ? {} : { traced: first ? portId(device.id, first.key) : undefined }),
    outageId: undefined,
  });
}

/** Öffnet den Raumplan an dem Standort, an dem dieses Möbel steht, und wählt es aus. */
export function showItem(itemId: string, more: Partial<State> = {}) {
  const item = st().doc.items.find((i) => i.id === itemId);
  if (item) useStore.setState({ view: 'plan', siteId: siteIdOf(item), selection: { type: 'item', id: itemId }, ...more });
}
