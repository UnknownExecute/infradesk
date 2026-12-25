import { create } from 'zustand';
import { deviceType } from './catalog';
import { demoDoc, emptyDoc } from './demo';
import { cableAt, freeAt, portId, resolvePort, splitPort } from './graph';
import type { Cable, Device, Doc, HistoryEntry, Item, Opening, Person, Room } from './types';

export type View = 'plan' | 'rack' | 'cables' | 'devices' | 'people' | 'maintenance';
export type SelType = 'item' | 'device' | 'port' | 'cable' | 'room' | 'opening' | 'person';
export interface Selection {
  type: SelType;
  id: string;
}
export type Layer = 'cables' | 'names' | 'wifi' | 'service';

const KEY = 'infradesk.doc.v1';

export const uid = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, '0')}-${`${d.getDate()}`.padStart(2, '0')}`;
};

/** Prüft eine geladene oder importierte Datei so weit, dass die Oberfläche damit arbeiten kann. */
export function parseDoc(raw: string): Doc | undefined {
  try {
    const d = JSON.parse(raw) as Doc;
    const lists = [d.rooms, d.openings, d.items, d.people, d.devices, d.cables, d.tasks];
    if (d.version !== 1 || !lists.every(Array.isArray)) return undefined;
    d.devices.forEach((x) => deviceType(x.typeId));
    if (d.cables.some((c) => !resolvePort(d, c.a) || !resolvePort(d, c.b))) return undefined;
    return { ...d, history: d.history ?? {}, vlans: d.vlans ?? {} };
  } catch {
    return undefined;
  }
}

function load(): Doc {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return parseDoc(raw) ?? demoDoc();
  } catch {
    /* Speicher gesperrt: mit Beispieldaten weiter */
  }
  return demoDoc();
}

interface State {
  doc: Doc;
  past: Doc[];
  future: Doc[];
  tag?: string;
  view: View;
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
  toast?: { text: string; key: number };

  /** Ändert das Dokument. Aufrufe mit gleichem `tag` werden zu einem Rückgängig-Schritt. */
  update: (fn: (doc: Doc) => void, tag?: string) => void;
  endGesture: () => void;
  undo: () => void;
  redo: () => void;
  replaceDoc: (doc: Doc) => void;
  set: (patch: Partial<State>) => void;
  select: (selection?: Selection) => void;
  traceFrom: (port?: string) => void;
  openRack: (rackId: string) => void;
  say: (text: string) => void;
}

export const useStore = create<State>()((set, get) => ({
  doc: load(),
  past: [],
  future: [],
  view: 'plan',
  editing: false,
  layers: { cables: true, names: true, wifi: false, service: true },
  cableColor: '#2f7de1',
  searchOpen: false,

  update: (fn, tag) =>
    set((s) => {
      const doc = structuredClone(s.doc);
      fn(doc);
      const joined = tag !== undefined && tag === s.tag;
      return { doc, past: joined ? s.past : [...s.past.slice(-79), s.doc], future: [], tag };
    }),
  endGesture: () => set({ tag: undefined }),
  undo: () =>
    set((s) => {
      const doc = s.past.at(-1);
      if (!doc) return s;
      return { ...clean(s, doc), past: s.past.slice(0, -1), future: [s.doc, ...s.future] };
    }),
  redo: () =>
    set((s) => {
      const doc = s.future[0];
      if (!doc) return s;
      return { ...clean(s, doc), past: [...s.past, s.doc], future: s.future.slice(1) };
    }),
  replaceDoc: (doc) =>
    set((s) => ({
      doc,
      past: [...s.past, s.doc],
      future: [],
      view: 'plan',
      rackId: undefined,
      selection: undefined,
      traced: undefined,
      outageId: undefined,
    })),
  set: (patch) => set(patch),
  select: (selection) => set({ selection }),
  traceFrom: (traced) => set({ traced, outageId: undefined }),
  openRack: (rackId) => set({ view: 'rack', rackId }),
  say: (text) => {
    const key = Date.now();
    set({ toast: { text, key } });
    setTimeout(() => get().toast?.key === key && set({ toast: undefined }), 3500);
  },
}));

const exists = (doc: Doc, sel?: Selection) => {
  if (!sel) return false;
  const list = { item: doc.items, device: doc.devices, cable: doc.cables, room: doc.rooms, opening: doc.openings, person: doc.people };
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
    outageId: doc.devices.some((d) => d.id === s.outageId) ? s.outageId : undefined,
    connectFrom: s.connectFrom && resolvePort(doc, s.connectFrom) ? s.connectFrom : undefined,
    ...(rackGone ? { rackId: undefined, view: 'plan' as const } : {}),
  };
}

let timer: ReturnType<typeof setTimeout> | undefined;
let warned = false;
useStore.subscribe((s, prev) => {
  if (s.doc === prev.doc) return;
  clearTimeout(timer);
  timer = setTimeout(save, 300);
});
function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(useStore.getState().doc));
  } catch {
    if (!warned) useStore.getState().say('Dieser Browser speichert nicht. Bitte als Datei sichern.');
    warned = true;
  }
}
if (typeof window !== 'undefined') window.addEventListener('pagehide', save);

/* ---------- Fachliche Aktionen ---------- */

const st = () => useStore.getState();

const dropDevices = (doc: Doc, ids: Set<string>) => {
  const gone = (port: string) => ids.has(splitPort(port)[0]);
  doc.devices = doc.devices.filter((d) => !ids.has(d.id));
  doc.cables = doc.cables.filter((c) => !gone(c.a) && !gone(c.b));
  doc.tasks = doc.tasks.filter((t) => !ids.has(t.targetId));
  for (const k of Object.keys(doc.vlans)) if (gone(k)) delete doc.vlans[k];
  for (const id of ids) delete doc.history[id];
};

export function removeSelection(sel: Selection) {
  st().update((doc) => {
    if (sel.type === 'item') {
      dropDevices(doc, new Set(doc.devices.filter((d) => d.itemId === sel.id).map((d) => d.id)));
      doc.items = doc.items.filter((i) => i.id !== sel.id);
      doc.tasks = doc.tasks.filter((t) => t.targetId !== sel.id);
      delete doc.history[sel.id];
    } else if (sel.type === 'device') dropDevices(doc, new Set([sel.id]));
    else if (sel.type === 'cable') doc.cables = doc.cables.filter((c) => c.id !== sel.id);
    else if (sel.type === 'room') doc.rooms = doc.rooms.filter((r) => r.id !== sel.id);
    else if (sel.type === 'opening') doc.openings = doc.openings.filter((o) => o.id !== sel.id);
    else if (sel.type === 'person') {
      doc.people = doc.people.filter((p) => p.id !== sel.id);
      doc.items.forEach((i) => i.personId === sel.id && delete i.personId);
    }
  });
  useStore.setState((s) => clean(s, s.doc));
}

export const addRoom = (room: Omit<Room, 'id'>) => {
  const r = { ...room, id: uid('r') };
  st().update((d) => void d.rooms.push(r));
  st().select({ type: 'room', id: r.id });
};
export const addOpening = (o: Omit<Opening, 'id'>) => {
  const n = { ...o, id: uid('o') };
  st().update((d) => void d.openings.push(n));
  st().select({ type: 'opening', id: n.id });
};
export const addItem = (item: Omit<Item, 'id'>, typeId?: string) => {
  const n = { ...item, id: uid('i') };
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

const PREFIX: Partial<Record<string, string>> = {
  switch: 'SW', router: 'RT', server: 'SRV', nas: 'NAS', ups: 'USV', pc: 'PC', laptop: 'NB', phone: 'TEL',
  printer: 'DR', ap: 'AP', tv: 'TV',
};

/** Nächster freier Name nach dem Muster SW-03. */
export function nextName(doc: Doc, typeId: string) {
  const type = deviceType(typeId);
  const prefix = PREFIX[type.category];
  if (!prefix) {
    if (type.category !== 'patch') return type.model;
    const used = new Set(doc.devices.map((d) => d.name));
    const letter = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].find((l) => !used.has(`Patchfeld ${l}`));
    return `Patchfeld ${letter ?? doc.devices.length}`;
  }
  const max = Math.max(
    0,
    ...doc.devices.map((d) => Number(new RegExp(`^${prefix}-(\\d+)`).exec(d.name)?.[1] ?? 0)),
  );
  return `${prefix}-${`${max + 1}`.padStart(2, '0')}`;
}

export function addDevice(typeId: string, itemId: string, unit?: number): Device | undefined {
  const { doc, update, select } = st();
  if (unit !== undefined && !freeAt(doc, itemId, unit, deviceType(typeId).units)) return undefined;
  const device: Device = { id: uid('d'), typeId, name: nextName(doc, typeId), itemId, unit };
  update((d) => void d.devices.push(device));
  select({ type: 'device', id: device.id });
  return device;
}

export function firstFree(doc: Doc, rackId: string, size: number) {
  const units = doc.items.find((i) => i.id === rackId)?.rack?.units ?? 0;
  for (let u = units - size + 1; u >= 1; u--) if (freeAt(doc, rackId, u, size)) return u;
  return undefined;
}

/** Warum zwei Ports nicht zusammenpassen, sonst undefined. */
export function connectProblem(doc: Doc, a: string, b: string): string | undefined {
  const pa = resolvePort(doc, a);
  const pb = resolvePort(doc, b);
  if (!pa || !pb) return 'Diesen Port gibt es nicht mehr.';
  if (pa.device.id === pb.device.id) return 'Beide Ports gehören zum selben Gerät.';
  if ((pa.def.kind === 'sfp') !== (pb.def.kind === 'sfp'))
    return 'SFP und RJ45 passen nicht zusammen.';
  if (cableAt(doc, a) || cableAt(doc, b)) return 'An diesem Port steckt schon ein Kabel.';
  return undefined;
}

export function connect(a: string, b: string): boolean {
  const { doc, update, say, cableColor } = st();
  const problem = connectProblem(doc, a, b);
  if (problem) {
    say(problem);
    return false;
  }
  const pa = resolvePort(doc, a)!;
  const inWall = pa.def.side === 'rear' && !!pa.def.through && !!resolvePort(doc, b)!.def.through;
  const cable: Cable = {
    id: uid('c'),
    a,
    b,
    color: inWall ? '#8b9096' : cableColor,
    type: pa.def.kind === 'sfp' ? 'LWL' : inWall ? 'Cat7' : 'Cat6a',
  };
  update((d) => void d.cables.push(cable));
  useStore.setState({ selection: { type: 'port', id: a }, traced: a, outageId: undefined, connectFrom: undefined });
  return true;
}

export function addHistory(targetId: string, text: string) {
  const entry: HistoryEntry = { id: uid('h'), date: today(), text, by: 'IT' };
  st().update((d) => {
    (d.history[targetId] ??= []).unshift(entry);
  });
}

export function addMonths(date: string, months: number) {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const last = new Date(y, m - 1 + months + 1, 0).getDate();
  const n = new Date(y, m - 1 + months, Math.min(d, last));
  return `${n.getFullYear()}-${`${n.getMonth() + 1}`.padStart(2, '0')}-${`${n.getDate()}`.padStart(2, '0')}`;
}

export function finishTask(taskId: string, note: string) {
  st().update((doc) => {
    const t = doc.tasks.find((x) => x.id === taskId)!;
    (doc.history[t.targetId] ??= []).unshift({
      id: uid('h'),
      date: today(),
      text: note.trim() ? `${t.title}: ${note.trim()}` : t.title,
      by: 'IT',
    });
    if (t.everyMonths > 0) {
      t.due = addMonths(today(), t.everyMonths);
      t.steps.forEach((s) => (s.done = false));
    } else doc.tasks = doc.tasks.filter((x) => x.id !== taskId);
  });
}

export const resetDemo = () => st().replaceDoc(demoDoc());
export const startEmpty = () => {
  st().replaceDoc(emptyDoc());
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
    ...(item?.rack ? { rackId: item.id } : {}),
    selection: port ? { type: 'port', id: port } : { type: 'device', id: device.id },
    ...(port ? { traced: port } : item?.rack ? {} : { traced: first ? portId(device.id, first.key) : undefined }),
    outageId: undefined,
  });
}
