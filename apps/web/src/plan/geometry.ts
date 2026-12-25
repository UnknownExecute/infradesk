import { deviceType } from '@infradesk/model';
import { itemOf, resolvePort, roomOf } from '@infradesk/model';
import type { Cable, Doc, Item, Opening, Room } from '@infradesk/model';

export interface Pt {
  x: number;
  y: number;
}

/** Punkt, an dem ein Kabel das Möbel verlässt */
export function anchor(item: Item): Pt {
  const r = (item.rot * Math.PI) / 180;
  const ly = item.kind === 'desk' ? -item.h / 2 + 6 : 0;
  return { x: item.x - Math.sin(r) * ly, y: item.y + Math.cos(r) * ly };
}

const rounded = (pts: Pt[], radius = 14) => {
  const p = pts.filter((q, i) => i === 0 || Math.hypot(q.x - pts[i - 1]!.x, q.y - pts[i - 1]!.y) > 0.5);
  let d = `M${p[0]!.x} ${p[0]!.y}`;
  for (let i = 1; i < p.length - 1; i++) {
    const [a, b, c] = [p[i - 1]!, p[i]!, p[i + 1]!];
    const la = Math.hypot(b.x - a.x, b.y - a.y);
    const lc = Math.hypot(c.x - b.x, c.y - b.y);
    const r = Math.min(radius, la / 2, lc / 2);
    d += `L${b.x + ((a.x - b.x) / la) * r} ${b.y + ((a.y - b.y) / la) * r}Q${b.x} ${b.y} ${b.x + ((c.x - b.x) / lc) * r} ${b.y + ((c.y - b.y) / lc) * r}`;
  }
  const e = p[p.length - 1]!;
  return `${d}L${e.x} ${e.y}`;
};

export interface Route {
  cable: Cable;
  d: string;
  from: Item;
  to: Item;
  /** Verlegt in Wand, Decke oder Trasse */
  fixed: boolean;
}

/** Verlauf aller Kabel, die zwei verschiedene Möbel verbinden. */
export function routes(doc: Doc): Route[] {
  const out: Route[] = [];
  let lane = 0;
  for (const cable of doc.cables) {
    const pa = resolvePort(doc, cable.a);
    const pb = resolvePort(doc, cable.b);
    const from = pa && itemOf(doc, pa.device);
    const to = pb && itemOf(doc, pb.device);
    if (!from || !to || from.id === to.id) continue;
    const a = anchor(from);
    const b = anchor(to);
    if (from.rack || to.rack) {
      const off = ((lane++ * 5) % 17) * 1.5 - 12;
      const sameRoom = roomOf(doc, from) && roomOf(doc, from) === roomOf(doc, to);
      const y = sameRoom ? Math.min(a.y, b.y) - 70 + off / 2 : doc.trunkY + off;
      const ax = from.rack ? a.x + off : a.x;
      const bx = to.rack ? b.x + off : b.x;
      out.push({
        cable,
        from,
        to,
        fixed: true,
        d: rounded([{ x: ax, y: a.y }, { x: ax, y }, { x: bx, y }, { x: bx, y: b.y }]),
      });
    } else {
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const second = splitKeyIsSecond(cable) ? -1 : 1;
      const bend = Math.min(26, len * 0.22) * second;
      out.push({
        cable,
        from,
        to,
        fixed: false,
        d: `M${a.x} ${a.y}Q${mx - ((b.y - a.y) / len) * bend} ${my + ((b.x - a.x) / len) * bend} ${b.x} ${b.y}`,
      });
    }
  }
  return out;
}
const splitKeyIsSecond = (c: Cable) => c.a.endsWith(':2') || c.b.endsWith(':2');

export const snap = (v: number, step = 10) => Math.round(v / step) * step;

interface WallHit {
  x: number;
  y: number;
  dir: 'h' | 'v';
  /** Richtung ins Rauminnere */
  inward: 1 | -1;
  dist: number;
}

/** Nächster Punkt auf einer Wand; `margin` hält Abstand zu den Ecken. */
export function nearestWall(rooms: Room[], p: Pt, margin = 0): WallHit | undefined {
  let best: WallHit | undefined;
  const hold = (v: number, a: number, b: number) =>
    b - a < margin * 2 ? (a + b) / 2 : Math.min(b - margin, Math.max(a + margin, v));
  for (const r of rooms) {
    const edges: WallHit[] = [
      { dir: 'h', x: hold(p.x, r.x, r.x + r.w), y: r.y, inward: 1, dist: 0 },
      { dir: 'h', x: hold(p.x, r.x, r.x + r.w), y: r.y + r.h, inward: -1, dist: 0 },
      { dir: 'v', x: r.x, y: hold(p.y, r.y, r.y + r.h), inward: 1, dist: 0 },
      { dir: 'v', x: r.x + r.w, y: hold(p.y, r.y, r.y + r.h), inward: -1, dist: 0 },
    ];
    const inside = p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
    for (const e of edges) {
      e.dist = Math.hypot(e.x - p.x, e.y - p.y) - (inside ? 0.01 : 0);
      if (!best || e.dist < best.dist) best = e;
    }
  }
  return best;
}

/** Dose an die nächste Wand setzen */
export function placeOutlet(rooms: Room[], p: Pt): Pick<Item, 'x' | 'y' | 'rot'> {
  const w = nearestWall(rooms, p, 20);
  if (!w) return { x: snap(p.x), y: snap(p.y), rot: 0 };
  return w.dir === 'h'
    ? { x: snap(w.x, 5), y: w.y + 8 * w.inward, rot: w.inward > 0 ? 0 : 180 }
    : { x: w.x + 8 * w.inward, y: snap(w.y, 5), rot: w.inward > 0 ? 270 : 90 };
}

export function placeOpening(rooms: Room[], p: Pt, len: number): Pick<Opening, 'x' | 'y' | 'dir'> | undefined {
  const w = nearestWall(rooms, p, len / 2 + 10);
  return w && { x: w.dir === 'h' ? snap(w.x, 5) : w.x, y: w.dir === 'v' ? snap(w.y, 5) : w.y, dir: w.dir };
}

/** Rastet eine Raumkante an Kanten der anderen Räume ein */
export function snapEdge(v: number, rooms: Room[], axis: 'x' | 'y', except?: string) {
  const size = axis === 'x' ? 'w' : 'h';
  let best = snap(v);
  let dist = 16;
  for (const r of rooms) {
    if (r.id === except) continue;
    for (const c of [r[axis], r[axis] + r[size]]) {
      if (Math.abs(c - v) < dist) {
        dist = Math.abs(c - v);
        best = c;
      }
    }
  }
  return best;
}

export function bounds(doc: Doc) {
  const boxes = [
    ...doc.rooms,
    ...doc.items.map((i) => ({ x: i.x - i.w / 2, y: i.y - i.h / 2, w: i.w, h: i.h })),
  ];
  if (!boxes.length) return { x: -100, y: -100, w: 1400, h: 900 };
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return {
    x: x - 20,
    y: y - 20,
    w: Math.max(...boxes.map((b) => b.x + b.w)) - x + 40,
    h: Math.max(...boxes.map((b) => b.y + b.h)) - y + 40,
  };
}

/** Anfangsport eines Möbels, von dem aus der Kabelweg gezeigt wird */
export function tracePortOf(doc: Doc, item: Item) {
  for (const d of doc.devices.filter((x) => x.itemId === item.id))
    for (const p of deviceType(d.typeId).ports) {
      const id = `${d.id}:${p.key}`;
      if (doc.cables.some((c) => c.a === id || c.b === id)) return id;
    }
  return undefined;
}
