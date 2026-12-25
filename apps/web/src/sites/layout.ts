import { gatewaysOf, siteList, sitePlan, tunnelEnd, type Device, type Doc, type Pt, type Site } from '@infradesk/model';

export const CARD = { w: 280, h: 234 };

export interface Port {
  device: Device;
  at: Pt;
  /** Richtung nach außen, für die Beschriftung */
  out: Pt;
}
export interface Node {
  site: Site;
  /** Mitte der Karte */
  x: number;
  y: number;
  plan: Doc;
  ports: Port[];
}

/** Lage aller Standorte im Schema. Ohne eigene Lage stehen sie im Kreis um den ersten. */
export function positions(doc: Doc): Map<string, Pt> {
  const [main, ...rest] = siteList(doc);
  const c = { x: main!.x ?? 0, y: main!.y ?? 0 };
  const out = new Map([[main!.id, c]]);
  const free = (p: Pt) => [...out.values()].every((q) => Math.abs(q.x - p.x) >= CARD.w + 40 || Math.abs(q.y - p.y) >= CARD.h + 60);
  for (const s of rest) if (s.x !== undefined && s.y !== undefined) out.set(s.id, { x: s.x, y: s.y });
  for (const s of rest) {
    if (out.has(s.id)) continue;
    for (let i = 0; ; i++) {
      const ring = 1 + Math.floor(i / 8);
      const a = ((40 + i * 50) * Math.PI) / 180;
      const p = { x: Math.round(c.x + Math.cos(a) * 560 * ring), y: Math.round(c.y + Math.sin(a) * 380 * ring) };
      if (!free(p)) continue;
      out.set(s.id, p);
      break;
    }
  }
  return out;
}

const SPACE = 64;
/** Punkt auf dem Kartenrand, `s` läuft ab der Mitte rechts im Uhrzeigersinn */
function onEdge(s: number): { at: Pt; out: Pt } {
  const { w, h } = CARD;
  const total = 2 * (w + h);
  let t = ((s % total) + total) % total;
  if (t < h / 2) return { at: { x: w / 2, y: t }, out: { x: 1, y: 0 } };
  t -= h / 2;
  if (t < w) return { at: { x: w / 2 - t, y: h / 2 }, out: { x: 0, y: 1 } };
  t -= w;
  if (t < h) return { at: { x: -w / 2, y: h / 2 - t }, out: { x: -1, y: 0 } };
  t -= h;
  if (t < w) return { at: { x: -w / 2 + t, y: -h / 2 }, out: { x: 0, y: -1 } };
  t -= w;
  return { at: { x: w / 2, y: -h / 2 + t }, out: { x: 1, y: 0 } };
}
/** Wo der Weg nach `to` den Kartenrand verlässt */
function edgeTowards(to: Pt): number {
  const { w, h } = CARD;
  const f = Math.min(w / 2 / Math.max(1e-6, Math.abs(to.x)), h / 2 / Math.max(1e-6, Math.abs(to.y)));
  const p = { x: to.x * f, y: to.y * f };
  if (Math.abs(p.x - w / 2) < 0.01) return p.y >= 0 ? p.y : 2 * (w + h) + p.y;
  if (Math.abs(p.y - h / 2) < 0.01) return h / 2 + (w / 2 - p.x);
  if (Math.abs(p.x + w / 2) < 0.01) return h / 2 + w + (h / 2 - p.y);
  return h / 2 + w + h + (p.x + w / 2);
}

/** Karten mit ihren Firewalls. Jede sitzt am Rand in Richtung ihrer Gegenstellen. */
export function layout(doc: Doc): Node[] {
  const pos = positions(doc);
  return siteList(doc).map((site) => {
    const c = pos.get(site.id)!;
    const placed = gatewaysOf(doc, site.id).map((device) => {
      const to = { x: 0, y: 0 };
      for (const t of doc.tunnels) {
        if (t.a !== device.id && t.b !== device.id) continue;
        const peer = pos.get(tunnelEnd(doc, t.a === device.id ? t.b : t.a)?.siteId ?? '');
        if (!peer) continue;
        const len = Math.hypot(peer.x - c.x, peer.y - c.y) || 1;
        to.x += (peer.x - c.x) / len;
        to.y += (peer.y - c.y) / len;
      }
      return { device, s: edgeTowards(Math.hypot(to.x, to.y) < 0.05 ? { x: 0, y: -1 } : to) };
    });
    placed.sort((a, b) => a.s - b.s);
    placed.forEach((p, i) => i > 0 && (p.s = Math.max(p.s, placed[i - 1]!.s + SPACE)));
    return {
      site, ...c, plan: sitePlan(doc, site.id),
      ports: placed.map(({ device, s }) => {
        const e = onEdge(s);
        return { device, out: e.out, at: { x: c.x + e.at.x, y: c.y + e.at.y } };
      }),
    };
  });
}

/** Seitlicher Abstand, damit mehrere Tunnel zwischen denselben Standorten nebeneinander liegen */
export function bends(doc: Doc, step: number): Map<string, number> {
  const pairs = new Map<string, string[]>();
  for (const t of doc.tunnels) {
    const key = [t.a, t.b].map((e) => tunnelEnd(doc, e)?.siteId ?? '').sort().join('|');
    pairs.set(key, [...(pairs.get(key) ?? []), t.id]);
  }
  const out = new Map<string, number>();
  for (const [key, ids] of pairs)
    ids.forEach((id, i) => {
      // Der Bogen soll auch bei vertauschten Enden zur selben Seite zeigen
      const t = doc.tunnels.find((x) => x.id === id)!;
      const turned = key.startsWith(`${tunnelEnd(doc, t.a)?.siteId ?? ''}|`) ? 1 : -1;
      out.set(id, turned * (i - (ids.length - 1) / 2) * step);
    });
  return out;
}
