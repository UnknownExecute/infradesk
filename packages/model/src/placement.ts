import type { Item, Opening, Room } from './types';

export interface Pt {
  x: number;
  y: number;
}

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
