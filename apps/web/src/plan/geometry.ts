import { deviceType } from '@infradesk/model';
import { itemOf, resolvePort, roomOf } from '@infradesk/model';
import type { Cable, Doc, Item, Pt } from '@infradesk/model';


/** Punkt, an dem ein Kabel das Möbel verlässt */
export function anchor(item: Item): Pt {
  const r = (item.rot * Math.PI) / 180;
  const ly = item.kind === 'desk' ? -item.h / 2 + 6 : 0;
  return { x: item.x - Math.sin(r) * ly, y: item.y + Math.cos(r) * ly };
}

export const rounded = (pts: Pt[], radius = 14) => {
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
