import { Minus, Plus, Maximize } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MAIN, editSite, freePorts, outage, siteImpact, sitePlan, placeOpening, placeOutlet, roomOf, snap, snapEdge, splitPort, trace, type Pt } from '@infradesk/model';
import { locked,
  addItem,
  addOpening,
  addRoom,
  removeSelection,
  useStore,
  type Selection,
} from '../model/store';
import type { Item, Opening, Room } from '@infradesk/model';
import { dueTone, IconButton, MARK } from '../ui/kit';
import { drag, usePanZoom, type Box, type Insets } from '../ui/usePanZoom';
import { anchor, bounds, routes, tracePortOf } from './geometry';
import { Portals, withPortals } from './Portals';
import { PlugDialog, plugIn, type Plug } from './PlugDialog';
import { PlanLibrary, type Tool } from './PlanLibrary';
import { initials, ItemShape, OpeningShape, Patterns, RoomFloor, RoomShade, WALL } from './shapes';

export const insetsFor = (panel: boolean, library: boolean): Insets => {
  const narrow = window.innerWidth < 800;
  return narrow
    ? { l: 12, r: 12, t: 64, b: panel ? window.innerHeight * 0.42 : 70 }
    : { l: library ? 250 : 32, r: panel ? 376 : 32, t: 128, b: 40 };
};

const rackBox = (i: Item): Box => ({ x: i.x - i.w / 2, y: i.y - i.h / 2, w: i.w, h: i.h });

/** Möbel, von denen sich ein Kabel ziehen lässt */
const PLUGS = new Set<Item['kind']>(['desk', 'outlet', 'ap', 'printer', 'tv', 'gateway']);

type Ghost =
  | { kind: 'item'; item: Omit<Item, 'id'> }
  | { kind: 'opening'; opening: Omit<Opening, 'id'> | undefined };

const HANDLES = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
] as const;

export function PlanView({ fromRack }: { fromRack?: string }) {
  const full = useStore((s) => s.doc);
  const siteId = useStore((s) => s.siteId);
  const doc = useMemo(() => sitePlan(full, siteId), [full, siteId]);
  const { selection, traced, editing, layers, outageId, set, select, traceFrom, update, endGesture } =
    useStore.getState();
  // einzeln abonnieren, damit nur echte Änderungen neu zeichnen
  useStore((s) => s.selection);
  useStore((s) => s.traced);
  useStore((s) => s.editing);
  useStore((s) => s.layers);
  useStore((s) => s.outageId);
  const preview = useStore((s) => s.preview);

  const { ref, cam, fit, toWorld, startPan, zoomBy, multi } = usePanZoom(0.12, 12);
  const [drawing, setDrawing] = useState(false);
  const [draft, setDraft] = useState<Box>();
  const [ghost, setGhost] = useState<Ghost>();
  const [pulling, setPulling] = useState<{ from: Item; to: Pt; over?: Item }>();
  const [plug, setPlug] = useState<Plug>();
  const busy = useRef(false);

  const fitAll = useCallback(
    (ms = 420) => {
      const s = useStore.getState();
      return fit(withPortals(s.doc, s.siteId, s.layers.links), insetsFor(!!s.selection, s.editing), ms);
    },
    [fit],
  );

  useLayoutEffect(() => {
    const s = useStore.getState();
    const rack = s.doc.items.find((i) => i.id === fromRack);
    if (rack) void fit(rackBox(rack), insetsFor(false, false)).then(() => fitAll(620));
    else void fitAll(0);
    // Nur beim Betreten der Ansicht
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Verdeckt das Detailfeld das gewählte Möbel, rückt der Plan zur Seite
  const selectedItem = selection?.type === 'item' ? selection.id : undefined;
  useEffect(() => {
    const s = useStore.getState();
    const it = s.doc.items.find((i) => i.id === selectedItem);
    const r = ref.current?.getBoundingClientRect();
    const m = ref.current?.querySelector<SVGGraphicsElement>(`[data-id="${selectedItem}"]`)?.getBoundingClientRect();
    if (it && r && m && r.width >= 800 && m.right > r.right - 372) void fitAll();
  }, [selectedItem, fitAll, ref]);

  const cables = useMemo(() => routes(doc), [doc]);
  const path = useMemo(() => (traced ? trace(doc, traced) : undefined), [doc, traced]);
  const onPath = useMemo(() => {
    const ids = new Set(path?.ports.map((p) => splitPort(p)[0]));
    return new Set(doc.devices.filter((d) => ids.has(d.id)).map((d) => d.itemId));
  }, [doc, path]);
  const offline = useMemo(() => {
    if (!outageId) return new Set<string>();
    const lost = outage(doc, outageId);
    return new Set(doc.devices.filter((d) => lost.has(d.id) || d.id === outageId).map((d) => d.itemId));
  }, [doc, outageId]);
  const impact = useMemo(() => (outageId ? siteImpact(full, outageId) : undefined), [full, outageId]);
  const badges = useMemo(() => {
    const map = new Map<string, 'bad' | 'warn'>();
    for (const t of doc.tasks) {
      const tone = dueTone(t.due);
      if (tone === 'ok') continue;
      const id = doc.devices.find((d) => d.id === t.targetId)?.itemId ?? t.targetId;
      if (map.get(id) !== 'bad') map.set(id, tone);
    }
    return map;
  }, [doc]);

  const tracing = !!path?.cables.length;
  const k = cam.k;
  const font = Math.min(13 / k, 30);
  const isSel = (type: Selection['type'], id: string) => selection?.type === type && selection.id === id;

  const enterRack = async (item: Item) => {
    if (busy.current) return;
    busy.current = true;
    await fit(rackBox(item), { l: 20, r: 20, t: 20, b: 20 }, 560);
    busy.current = false;
    set({ view: 'rack', rackId: item.id, selection: undefined });
  };

  const clickItem = (item: Item) => {
    if (item.rack) return void enterRack(item);
    select({ type: 'item', id: item.id });
    traceFrom(tracePortOf(doc, item));
  };

  /* ---------- Kabel ziehen ---------- */

  /** Möbel mit Netzwerkanschluss unter dem Zeiger, bei kleinen Dosen auch knapp daneben */
  const plugAt = (ev: PointerEvent, from: Item) => {
    const usable = doc.items.filter((i) => i.id !== from.id && (i.rack || PLUGS.has(i.kind)));
    const id = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-id]')?.getAttribute('data-id');
    const p = toWorld(ev.clientX, ev.clientY);
    const near = usable.filter((i) => i.kind === 'outlet' && Math.hypot(i.x - p.x, i.y - p.y) * k < 22);
    return near[0] ?? usable.find((i) => i.id === id);
  };

  const plugTogether = (from: Item, to: Item) => {
    const { say } = useStore.getState();
    const box = [from, to].find((i) => i.kind === 'outlet');
    const rack = [from, to].find((i) => i.rack);
    const other = from === box || from === rack ? to : from;
    const none = (i: Item) => say(`An ${i.name} ist kein Anschluss mehr frei.`);
    if (rack) {
      // Im Schrank gibt es viele Ports, dort wählt man selbst
      const start = freePorts(doc, other.id, 'rear')[0];
      return start ? set({ connectFrom: start.id }) : none(other);
    }
    if (!box || other.kind === 'outlet') return say('Zieh das Kabel zwischen einer Dose und einem Arbeitsplatz oder Gerät.');
    const port = freePorts(doc, box.id)[0];
    if (!port) return none(box);
    const waiting = freePorts(doc, other.id);
    if (waiting.length === 1) plugIn(port.id, waiting[0]!.id, other);
    else if (other.kind === 'desk') setPlug({ port: port.id, desk: other });
    else none(other);
  };

  const pullCable = (e: React.PointerEvent, item: Item, onClick?: () => void) => {
    if (e.button === 2) return;
    e.stopPropagation();
    const start = { x: e.clientX, y: e.clientY };
    let moved = false;
    drag(e, {
      move: (ev) => {
        if (multi.current) return setPulling(undefined);
        if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 5) return;
        moved = true;
        setPulling({ from: item, to: toWorld(ev.clientX, ev.clientY), over: plugAt(ev, item) });
      },
      end: (ev, cancelled) => {
        setPulling(undefined);
        if (cancelled || multi.current) return;
        if (!moved) return onClick?.();
        const target = plugAt(ev, item);
        if (target) plugTogether(item, target);
      },
    });
  };

  /* ---------- Einrichten ---------- */

  const moveItem = (e: React.PointerEvent, item: Item) => {
    e.stopPropagation();
    select({ type: 'item', id: item.id });
    const start = toWorld(e.clientX, e.clientY);
    const tag = `move-${item.id}-${e.timeStamp}`;
    let moved = false;
    drag(e, {
      move: (ev) => {
        if (multi.current) return;
        const p = toWorld(ev.clientX, ev.clientY);
        if (!moved && Math.hypot(p.x - start.x, p.y - start.y) * k < 4) return;
        moved = true;
        const at = { x: item.x + p.x - start.x, y: item.y + p.y - start.y };
        update((d) => {
          const it = d.items.find((i) => i.id === item.id);
          if (it) Object.assign(it, item.kind === 'outlet' ? placeOutlet(sitePlan(d, siteId).rooms, at) : { x: snap(at.x, 5), y: snap(at.y, 5) });
        }, tag);
      },
      end: endGesture,
    });
  };

  const moveOpening = (e: React.PointerEvent, o: Opening) => {
    e.stopPropagation();
    select({ type: 'opening', id: o.id });
    const tag = `open-${o.id}-${e.timeStamp}`;
    const from = { x: e.clientX, y: e.clientY };
    let moved = false;
    drag(e, {
      move: (ev) => {
        if (!moved && Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < 4) return;
        moved = true;
        const p = toWorld(ev.clientX, ev.clientY);
        update((d) => {
          const it = d.openings.find((x) => x.id === o.id);
          if (it) Object.assign(it, placeOpening(sitePlan(d, siteId).rooms, p, o.len));
        }, tag);
      },
      end: endGesture,
    });
  };

  const moveRoom = (e: React.PointerEvent, room: Room) => {
    const start = toWorld(e.clientX, e.clientY);
    const tag = `room-${room.id}-${e.timeStamp}`;
    const base = sitePlan(useStore.getState().doc, siteId);
    const inside = new Set(base.items.filter((i) => roomOf(base, i)?.id === room.id).map((i) => i.id));
    const onEdge = (r: Room, o: Opening) =>
      o.dir === 'h'
        ? (o.y === r.y || o.y === r.y + r.h) && o.x > r.x && o.x < r.x + r.w
        : (o.x === r.x || o.x === r.x + r.w) && o.y > r.y && o.y < r.y + r.h;
    const doors = new Set(base.openings.filter((o) => onEdge(room, o)).map((o) => o.id));
    drag(e, {
      move: (ev) => {
        if (multi.current) return;
        const p = toWorld(ev.clientX, ev.clientY);
        const rawX = room.x + p.x - start.x;
        const rawY = room.y + p.y - start.y;
        const others = base.rooms.filter((r) => r.id !== room.id);
        const pick = (raw: number, size: number, axis: 'x' | 'y') => {
          const a = snapEdge(raw, others, axis);
          const b = snapEdge(raw + size, others, axis) - size;
          return Math.abs(b - raw) < Math.abs(a - raw) ? b : a;
        };
        const dx = pick(rawX, room.w, 'x') - room.x;
        const dy = pick(rawY, room.h, 'y') - room.y;
        update((d) => {
          const shift = <T extends { id: string; x: number; y: number }>(list: T[], old: T[], ids: Set<string>) =>
            list.forEach((it) => {
              if (!ids.has(it.id)) return;
              const o = old.find((x) => x.id === it.id)!;
              it.x = o.x + dx;
              it.y = o.y + dy;
            });
          shift(d.rooms, base.rooms, new Set([room.id]));
          shift(d.items, base.items, inside);
          shift(d.openings, base.openings, doors);
        }, tag);
      },
      end: endGesture,
    });
  };

  const resizeRoom = (e: React.PointerEvent, room: Room, hx: number, hy: number) => {
    e.stopPropagation();
    const tag = `size-${room.id}-${e.timeStamp}`;
    const MIN = 80;
    drag(e, {
      move: (ev) => {
        const p = toWorld(ev.clientX, ev.clientY);
        update((d) => {
          const r = d.rooms.find((x) => x.id === room.id)!;
          const { rooms } = sitePlan(d, siteId);
          const px = snapEdge(p.x, rooms, 'x', room.id);
          const py = snapEdge(p.y, rooms, 'y', room.id);
          if (hx < 0) {
            r.x = Math.min(px, room.x + room.w - MIN);
            r.w = room.x + room.w - r.x;
          } else if (hx > 0) r.w = Math.max(MIN, px - room.x);
          if (hy < 0) {
            r.y = Math.min(py, room.y + room.h - MIN);
            r.h = room.y + room.h - r.y;
          } else if (hy > 0) r.h = Math.max(MIN, py - room.y);
        }, tag);
      },
      end: endGesture,
    });
  };

  const moveTrunk = (e: React.PointerEvent) => {
    e.stopPropagation();
    const tag = `trunk-${e.timeStamp}`;
    drag(e, {
      move: (ev) => {
        const y = snap(toWorld(ev.clientX, ev.clientY).y);
        update((d) => void ((siteId === MAIN ? d : editSite(d, siteId)!).trunkY = y), tag);
      },
      end: endGesture,
    });
  };

  const drawRoom = (e: React.PointerEvent) => {
    const at = (p: Pt) => ({ x: snapEdge(p.x, doc.rooms, 'x'), y: snapEdge(p.y, doc.rooms, 'y') });
    const a = at(toWorld(e.clientX, e.clientY));
    let box: Box | undefined;
    drag(e, {
      move: (ev) => {
        const b = at(toWorld(ev.clientX, ev.clientY));
        box = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
        setDraft(box);
      },
      end: () => {
        setDraft(undefined);
        if (box && box.w >= 80 && box.h >= 80) {
          addRoom({ ...box, name: `Raum ${doc.rooms.length + 1}`, floor: 'carpet' });
          setDrawing(false);
        }
      },
    });
  };

  const ghostAt = (tool: Tool, p: Pt): Ghost => {
    if (tool.opening) {
      const { kind, len } = tool.opening;
      const pos = placeOpening(doc.rooms, p, len);
      return { kind: 'opening', opening: pos && { kind, len, flip: 0, ...pos } };
    }
    const item = tool.item!;
    const n = doc.items.filter((i) => i.kind === item.kind).length + 1;
    const name = tool.numbered ? `${item.name} ${`${n}`.padStart(2, '0')}` : item.name;
    const pos = item.kind === 'outlet' ? placeOutlet(doc.rooms, p) : { x: snap(p.x, 5), y: snap(p.y, 5) };
    return { kind: 'item', item: { ...item, name, ...pos } };
  };
  const drop = (g: Ghost, tool: Tool) => {
    if (g.kind === 'item') addItem(g.item, tool.typeId);
    else if (g.opening) addOpening(g.opening);
    else useStore.getState().say('Türen und Fenster brauchen eine Wand. Zeichne zuerst einen Raum.');
  };
  const inCanvas = (x: number, y: number) => {
    const el = document.elementFromPoint(x, y);
    return !!el && !!ref.current?.contains(el);
  };
  const dragTool = (e: React.PointerEvent, tool: Tool) => {
    const from = { x: e.clientX, y: e.clientY };
    let moved = false;
    drag(e, {
      move: (ev) => {
        if (!moved && Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < 5) return;
        moved = true;
        setGhost(inCanvas(ev.clientX, ev.clientY) ? ghostAt(tool, toWorld(ev.clientX, ev.clientY)) : undefined);
      },
      end: (ev, cancelled) => {
        setGhost(undefined);
        if (moved && !cancelled && inCanvas(ev.clientX, ev.clientY))
          drop(ghostAt(tool, toWorld(ev.clientX, ev.clientY)), tool);
        // Der Klick nach dem Ziehen soll nichts zusätzlich anlegen
        if (moved) window.addEventListener('click', (c) => c.stopPropagation(), { capture: true, once: true });
      },
    });
  };
  const addTool = (tool: Tool) => {
    const r = ref.current!.getBoundingClientRect();
    drop(ghostAt(tool, toWorld(r.left + r.width / 2, r.top + r.height / 2)), tool);
  };

  const entered = useRef(false);
  useEffect(() => {
    if (!editing) setDrawing(false);
    if (entered.current) void fitAll();
    entered.current = true;
  }, [editing, fitAll]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest('input,textarea,select,dialog')) return;
      const s = useStore.getState();
      const sel = s.selection;
      if (e.key === 'Escape') {
        setDrawing(false);
        set({ selection: undefined, traced: undefined, outageId: undefined });
      }
      if (!s.editing || !sel) return;
      if (e.key === 'Delete' || e.key === 'Backspace') removeSelection(sel);
      if (sel.type !== 'item') return;
      if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.metaKey) rotateItem(sel.id);
      const step = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, -5], ArrowDown: [0, 5] }[e.key];
      if (step) {
        e.preventDefault();
        s.update((d) => {
          const it = d.items.find((i) => i.id === sel.id)!;
          it.x += step[0]!;
          it.y += step[1]!;
        }, `nudge-${sel.id}`);
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [set]);

  const person = (item: Item) => doc.people.find((p) => p.id === item.personId);
  const plugItem = drawing || pulling || selection?.type !== 'item' ? undefined : doc.items.find((i) => i.id === selection.id && PLUGS.has(i.kind));
  const selRoom = selection?.type === 'room' ? doc.rooms.find((r) => r.id === selection.id) : undefined;

  const background = (e: React.PointerEvent) => {
    if (e.button === 2) return;
    if (drawing) return drawRoom(e);
    startPan(e, () => set({ selection: undefined, traced: undefined }));
  };

  const drawItem = (item: Item) => {
    const who = person(item);
    const dim = (tracing && !onPath.has(item.id)) || (outageId && !offline.has(item.id));
    const rackHint = item.rack && !editing;
    return (
      <g
        key={item.id}
        data-item={item.kind}
        data-id={item.id}
        data-name={item.name}
        transform={`translate(${item.x} ${item.y})`}
        opacity={dim && !item.rack ? 0.42 : 1}
        className={rackHint ? 'group' : undefined}
        style={{ cursor: editing ? 'move' : item.kind === 'outlet' && !locked() ? 'crosshair' : 'pointer', outline: 'none' }}
        role="button"
        tabIndex={0}
        aria-label={item.rack ? `${item.name} öffnen` : (who?.name ?? item.name)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          if (editing) select({ type: 'item', id: item.id });
          else clickItem(item);
        }}
        onPointerDown={(e) => {
          if (drawing) return;
          if (editing) return moveItem(e, item);
          if (item.kind === 'outlet' && !locked()) return pullCable(e, item, () => clickItem(item));
          e.stopPropagation();
          startPan(e, () => clickItem(item));
        }}
        onDoubleClick={() => editing && item.rack && enterRack(item)}
      >
        <g transform={`rotate(${item.rot})`}>
          <ItemShape item={item} person={who} offline={offline.has(item.id)} />
          {rackHint && (
            <rect
              x={-item.w / 2 - 5}
              y={-item.h / 2 - 5}
              width={item.w + 10}
              height={item.h + 10}
              rx="6"
              fill="none"
              stroke="var(--trace)"
              strokeWidth="3"
              className="opacity-0 transition-opacity group-hover:opacity-100"
            />
          )}
          {isSel('item', item.id) && (
            <rect
              x={-item.w / 2 - 6}
              y={-item.h / 2 - 6}
              width={item.w + 12}
              height={item.h + (item.kind === 'desk' ? 62 : 12)}
              rx="7"
              fill="none"
              stroke="var(--trace)"
              strokeWidth={2.2 / k}
            />
          )}
        </g>
      </g>
    );
  };

  const wallItems = doc.items.filter((i) => i.kind === 'outlet' || i.kind === 'ap' || i.kind === 'tv');
  const floorItems = doc.items.filter((i) => !wallItems.includes(i));

  return (
    <div className="absolute inset-0">
      <svg
        ref={ref}
        className="scene size-full"
        role="group"
        aria-label={`Raumplan ${doc.floor}`}
        style={{ cursor: drawing ? 'crosshair' : 'grab' }}
        onPointerDown={background}
      >
        <Patterns />
        <g transform={`translate(${cam.x} ${cam.y}) scale(${k})`}>
          {editing && (
            <>
              <pattern id="grid" width="100" height="100" patternUnits="userSpaceOnUse">
                <path d="M0 0H100M0 0V100" stroke="var(--ink)" strokeOpacity=".09" strokeWidth={1 / k} />
              </pattern>
              <rect x="-5000" y="-5000" width="12000" height="12000" fill="url(#grid)" />
            </>
          )}
          <g fill="none" stroke="#000" strokeOpacity=".16" strokeWidth={WALL} transform="translate(9 11)" pointerEvents="none">
            {doc.rooms.map((r) => (
              <rect key={r.id} x={r.x} y={r.y} width={r.w} height={r.h} fill="#000" fillOpacity=".16" />
            ))}
          </g>
          {doc.rooms.map((r) => (
            <g
              key={r.id}
              onPointerDown={(e) => {
                if (drawing || e.button === 2) return;
                e.stopPropagation();
                if (editing && isSel('room', r.id)) return moveRoom(e, r);
                startPan(e, () =>
                  editing ? set({ selection: { type: 'room', id: r.id }, traced: undefined }) : set({ selection: undefined, traced: undefined }),
                );
              }}
            >
              <RoomFloor room={r} />
            </g>
          ))}
          {doc.rooms.map((r) => (
            <RoomShade key={r.id} room={r} />
          ))}


          <g fill="none" stroke="var(--wall)" strokeWidth={WALL} strokeLinejoin="miter" pointerEvents="none">
            {doc.rooms.map((r) => (
              <rect key={r.id} x={r.x} y={r.y} width={r.w} height={r.h} />
            ))}
          </g>
          {doc.openings.map((o) => (
            <g
              key={o.id}
              data-opening={o.kind}
              pointerEvents={editing && !drawing ? undefined : 'none'}
              style={{ cursor: 'move' }}
              onPointerDown={(e) => moveOpening(e, o)}
            >
              <OpeningShape o={o} selected={isSel('opening', o.id)} />
            </g>
          ))}

          {layers.wifi &&
            doc.items
              .filter((i) => i.kind === 'ap')
              .map((i) => (
                <g key={i.id} pointerEvents="none" fill="#1fa35c">
                  <circle cx={i.x} cy={i.y} r="620" fillOpacity=".07" />
                  <circle cx={i.x} cy={i.y} r="400" fillOpacity=".09" />
                  <circle cx={i.x} cy={i.y} r="200" fillOpacity=".12" />
                </g>
              ))}

          {floorItems.map(drawItem)}

          {doc.rooms.map((r) => (
            <text key={r.id} x={r.x + 18} y={r.y + r.h - 18} fontSize={font} fill="var(--soft)" fontWeight="500" stroke="var(--panel)" strokeOpacity=".55" strokeWidth={3 / k} paintOrder="stroke" pointerEvents="none">
              {r.name}
            </text>
          ))}

          {layers.cables && (
            <g fill="none" pointerEvents="none" strokeLinejoin="round" opacity={tracing || outageId ? 0.16 : editing ? 0.3 : 0.72}>
              {cables.map((r) => (
                <path key={r.cable.id} d={r.d} stroke={r.fixed ? 'var(--wire)' : r.cable.color} strokeWidth={r.fixed ? 1.1 : 2.6} />
              ))}
            </g>
          )}
          {editing && layers.cables && doc.rooms.length > 0 && (
            <g onPointerDown={moveTrunk} style={{ cursor: 'ns-resize' }} data-trunk>
              <line x1={bounds(doc).x} x2={bounds(doc).x + bounds(doc).w} y1={doc.trunkY} y2={doc.trunkY} stroke="transparent" strokeWidth="24" />
              <line x1={bounds(doc).x} x2={bounds(doc).x + bounds(doc).w} y1={doc.trunkY} y2={doc.trunkY} stroke="var(--ink)" strokeWidth={1.5 / k} strokeDasharray={`${8 / k} ${6 / k}`} />
              <text x={bounds(doc).x + 24} y={doc.trunkY - 8 / k} fontSize={font} fill="var(--ink)" fontWeight="600">
                Kabeltrasse
              </text>
            </g>
          )}

          {wallItems.map(drawItem)}

          {path && (
            <g fill="none" pointerEvents="none" strokeLinecap="round" data-trace>
              {cables
                .filter((r) => path.cables.includes(r.cable.id))
                .map((r) => (
                  <g key={r.cable.id}>
                    <path d={r.d} stroke="var(--panel)" strokeWidth={8 / Math.sqrt(k)} strokeOpacity=".8" />
                    <path d={r.d} stroke="var(--trace)" strokeWidth={4.4 / Math.sqrt(k)} />
                    <path d={r.d} stroke="#fff" strokeWidth={1.7 / Math.sqrt(k)} strokeDasharray="6 18" className="flow" />
                  </g>
                ))}
            </g>
          )}

          {layers.links && !editing && <Portals full={full} doc={doc} siteId={siteId} impact={impact} failed={outageId} dim={tracing} startPan={startPan} />}

          <g pointerEvents="none">
            {doc.items.map((item) => {
              const who = person(item);
              const dim = (tracing && !onPath.has(item.id)) || (!!outageId && !offline.has(item.id));
              const lost = offline.has(item.id);
              const badge = layers.service ? badges.get(item.id) : undefined;
              const a = (item.rot * Math.PI) / 180;
              const seat = { x: item.x - Math.sin(a) * (item.h / 2 + 26), y: item.y + Math.cos(a) * (item.h / 2 + 26) };
              return (
                <g key={item.id}>
                  {who && item.kind === 'desk' && (
                    <g opacity={dim ? 0.45 : 1}>
                      <circle cx={seat.x} cy={seat.y} r="17" fill={lost ? '#c21d2e' : onPath.has(item.id) ? 'var(--trace)' : 'var(--ink)'} stroke="var(--panel)" strokeWidth="2.5" />
                      <text x={seat.x} y={seat.y + 4.6} fontSize="13" fontWeight="700" textAnchor="middle" fill={lost || onPath.has(item.id) ? '#fff' : 'var(--panel)'}>
                        {initials(who.name)}
                      </text>
                      {layers.names && k > 0.3 && (
                        <text x={seat.x} y={seat.y + 20 + font} fontSize={font} fontWeight="600" textAnchor="middle" fill="var(--ink)" stroke="var(--panel)" strokeWidth={3 / k} strokeOpacity=".75" paintOrder="stroke">
                          {who.name}
                        </text>
                      )}
                    </g>
                  )}
                  {item.rack && k > 0.3 && (
                    <text x={item.x} y={item.y + item.h / 2 + 8 + font} fontSize={font} fontWeight="600" textAnchor="middle" fill="var(--ink)" stroke="var(--panel)" strokeWidth={3 / k} strokeOpacity=".75" paintOrder="stroke">
                      {item.name}
                    </text>
                  )}
                  {badge && (
                    <g transform={`translate(${item.x + item.w / 2} ${item.y - item.h / 2})`}>
                      <circle r="10" fill={badge === 'bad' ? '#c21d2e' : '#f2b705'} stroke="var(--panel)" strokeWidth="2.5" />
                      <path d="M0 -5V1.4M0 4.4V4.8" stroke={badge === 'bad' ? '#fff' : '#17191a'} strokeWidth="2.6" strokeLinecap="round" />
                    </g>
                  )}
                </g>
              );
            })}
          </g>

          {preview && (
            <g data-preview pointerEvents="none" fill="none" strokeWidth={3 / k}>
              {[...doc.rooms.map((r) => ({ ...r, turn: '' })), ...doc.items.map((i) => ({ id: i.id, x: i.x - i.w / 2 - 6, y: i.y - i.h / 2 - 6, w: i.w + 12, h: i.h + 12, turn: `rotate(${i.rot} ${i.x} ${i.y})` }))].map((b) => {
                const mark = preview.marks.get(b.id) ?? (doc.devices.some((d) => d.itemId === b.id && preview.marks.has(d.id)) ? 'changed' : undefined);
                return mark && <rect key={b.id} data-mark={mark} x={b.x} y={b.y} width={b.w} height={b.h} rx="5" transform={b.turn} stroke={MARK[mark]} />;
              })}
              {cables.filter((r) => preview.marks.has(r.cable.id)).map((r) => (
                <path key={r.cable.id} d={r.d} stroke={MARK[preview.marks.get(r.cable.id)!]} strokeWidth="6" strokeOpacity=".6" />
              ))}
              {sitePlan(preview.before, siteId).items.filter((i) => !doc.items.some((x) => x.id === i.id)).map((i) => (
                <g key={i.id} data-mark="gone" transform={`translate(${i.x} ${i.y}) rotate(${i.rot})`}>
                  <g opacity=".4">
                    <ItemShape item={i} />
                  </g>
                  <rect x={-i.w / 2 - 6} y={-i.h / 2 - 6} width={i.w + 12} height={i.h + 12} rx="5" stroke={MARK.gone} strokeDasharray={`${8 / k} ${5 / k}`} />
                </g>
              ))}
              {sitePlan(preview.before, siteId).rooms.filter((r) => !doc.rooms.some((x) => x.id === r.id)).map((r) => (
                <rect key={r.id} data-mark="gone" x={r.x} y={r.y} width={r.w} height={r.h} stroke={MARK.gone} strokeDasharray={`${8 / k} ${5 / k}`} />
              ))}
            </g>
          )}

          {plugItem && !locked() && (
            <g
              data-plug
              transform={`translate(${plugItem.x + (plugItem.rot % 180 ? plugItem.h : plugItem.w) / 2 + 16 / k} ${plugItem.y + (plugItem.rot % 180 ? plugItem.w : plugItem.h) / 2 + 16 / k}) scale(${1 / k})`}
              style={{ cursor: 'crosshair' }}
              onPointerDown={(e) => pullCable(e, plugItem)}
            >
              <title>Kabel ziehen</title>
              <circle r="14" fill="var(--trace)" stroke="var(--panel)" strokeWidth="2.5" />
              <path d="M-3 -7V-3M3 -7V-3M-5.5 -3H5.5V0A5.5 5.5 0 0 1 -5.5 0ZM0 5.5V9" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </g>
          )}
          {pulling && (
            <g pointerEvents="none" fill="none" stroke="var(--trace)" data-pulling>
              {pulling.over && (
                <rect
                  x={pulling.over.x - pulling.over.w / 2 - 8}
                  y={pulling.over.y - pulling.over.h / 2 - 8}
                  width={pulling.over.w + 16}
                  height={pulling.over.h + 16}
                  rx="7"
                  transform={`rotate(${pulling.over.rot} ${pulling.over.x} ${pulling.over.y})`}
                  strokeWidth={3 / k}
                />
              )}
              <line x1={anchor(pulling.from).x} y1={anchor(pulling.from).y} x2={(pulling.over ? anchor(pulling.over) : pulling.to).x} y2={(pulling.over ? anchor(pulling.over) : pulling.to).y} strokeWidth={4 / k} strokeLinecap="round" />
            </g>
          )}

          {editing && selRoom && (
            <g>
              <rect x={selRoom.x} y={selRoom.y} width={selRoom.w} height={selRoom.h} fill="none" stroke="var(--trace)" strokeWidth={2.5 / k} pointerEvents="none" />
              <text x={selRoom.x + selRoom.w / 2} y={selRoom.y + selRoom.h / 2} textAnchor="middle" fontSize={font * 1.15} fontWeight="700" fill="var(--ink)" stroke="var(--panel)" strokeWidth={4 / k} paintOrder="stroke" pointerEvents="none">
                {`${(selRoom.w / 100).toFixed(1).replace('.', ',')} × ${(selRoom.h / 100).toFixed(1).replace('.', ',')} m`}
              </text>
              {HANDLES.map(([hx, hy]) => (
                <rect
                  key={`${hx}${hy}`}
                  data-handle={`${hx},${hy}`}
                  x={selRoom.x + (selRoom.w * (hx + 1)) / 2 - 6 / k}
                  y={selRoom.y + (selRoom.h * (hy + 1)) / 2 - 6 / k}
                  width={12 / k}
                  height={12 / k}
                  rx={3 / k}
                  fill="var(--panel)"
                  stroke="var(--trace)"
                  strokeWidth={2 / k}
                  style={{ cursor: hx === 0 ? 'ns-resize' : hy === 0 ? 'ew-resize' : hx === hy ? 'nwse-resize' : 'nesw-resize' }}
                  onPointerDown={(e) => resizeRoom(e, selRoom, hx, hy)}
                />
              ))}
            </g>
          )}
          {draft && (
            <g pointerEvents="none">
              <rect x={draft.x} y={draft.y} width={draft.w} height={draft.h} fill="var(--trace)" fillOpacity=".12" stroke="var(--trace)" strokeWidth={2.5 / k} />
              <text x={draft.x + draft.w / 2} y={draft.y + draft.h / 2} textAnchor="middle" fontSize={font * 1.15} fontWeight="700" fill="var(--ink)">
                {`${(draft.w / 100).toFixed(1).replace('.', ',')} × ${(draft.h / 100).toFixed(1).replace('.', ',')} m`}
              </text>
            </g>
          )}
          {ghost?.kind === 'item' && (
            <g transform={`translate(${ghost.item.x} ${ghost.item.y}) rotate(${ghost.item.rot})`} opacity=".75" pointerEvents="none">
              <ItemShape item={{ ...ghost.item, id: 'ghost' }} />
            </g>
          )}
          {ghost?.kind === 'opening' && ghost.opening && (
            <g pointerEvents="none">
              <OpeningShape o={{ ...ghost.opening, id: 'ghost' }} selected />
            </g>
          )}
        </g>
      </svg>

      {editing && (
        <PlanLibrary
          drawing={drawing}
          onDraw={() => {
            select(undefined);
            setDrawing((v) => !v);
          }}
          onDrag={dragTool}
          onAdd={addTool}
        />
      )}
      {doc.rooms.length === 0 && !drawing && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center p-6">
          <div className="float pointer-events-auto max-w-sm p-6 text-center">
            <h2 className="text-lg font-semibold">Dein Plan ist noch leer</h2>
            <p className="mt-1 mb-4 text-soft">Zieh auf der Fläche den ersten Raum auf. Danach kommen Türen, Möbel und Schränke dazu.</p>
            <button
              type="button"
              className="min-h-10 rounded-lg bg-ink px-4 font-medium text-panel"
              onClick={() => {
                set({ editing: true });
                setDrawing(true);
              }}
            >
              Ersten Raum zeichnen
            </button>
          </div>
        </div>
      )}
      {plug && <PlugDialog plug={plug} onClose={() => setPlug(undefined)} />}
      <ZoomBar onZoom={zoomBy} onFit={() => void fitAll()} shifted={!!selection} />
    </div>
  );
}

export function ZoomBar({
  onZoom,
  onFit,
  shifted,
  low,
}: {
  onZoom: (f: number) => void;
  onFit: () => void;
  shifted: boolean;
  /** Darunter steht noch eine Zeile */
  low?: boolean;
}) {
  return (
    <div className={`float absolute ${low ? 'bottom-10' : 'bottom-4'} flex flex-col p-1 max-[799px]:hidden ${shifted ? 'right-[372px]' : 'right-4'}`}>
      <IconButton label="Vergrößern" onClick={() => onZoom(1.35)}>
        <Plus size={18} />
      </IconButton>
      <IconButton label="Verkleinern" onClick={() => onZoom(1 / 1.35)}>
        <Minus size={18} />
      </IconButton>
      <IconButton label="Alles zeigen" onClick={onFit}>
        <Maximize size={17} />
      </IconButton>
    </div>
  );
}

export function rotateItem(id: string) {
  useStore.getState().update((d) => {
    const it = d.items.find((i) => i.id === id);
    if (it) it.rot = ((it.rot + 90) % 360) as Item['rot'];
  });
}

