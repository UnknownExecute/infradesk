import type { Box } from '../ui/usePanZoom';

/** Kartenserver von OpenStreetMap. Es werden nur die sichtbaren Kacheln geladen. */
export const tileUrl = (z: number, x: number, y: number) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
const SEARCH = 'https://nominatim.openstreetmap.org/search';

export const TILE = 256;
export const MAX_TILE_ZOOM = 19;

/** Lage auf einer Weltkarte mit 256 × 256 Einheiten (Web-Mercator) */
export function project(lat: number, lon: number) {
  const s = Math.sin((lat * Math.PI) / 180);
  return { x: TILE * (lon / 360 + 0.5), y: TILE * (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) };
}
export function unproject(p: { x: number; y: number }) {
  const n = Math.PI * (1 - (2 * p.y) / TILE);
  return { lat: (Math.atan(Math.sinh(n)) * 180) / Math.PI, lon: (p.x / TILE - 0.5) * 360 };
}
/** Wie groß ein Zentimeter an diesem Breitengrad auf der Weltkarte ist */
export const centimetre = (lat: number) => (0.01 * TILE) / (40_075_016.686 * Math.cos((lat * Math.PI) / 180));

/** Ausschnitt um alle Punkte, nie enger als ein Häuserblock */
export function around(points: { x: number; y: number }[]): Box {
  if (!points.length) return { x: 132, y: 85, w: 8, h: 6 };
  const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)];
  const min = 0.0004;
  const w = Math.max(min, Math.max(...xs) - Math.min(...xs));
  const h = Math.max(min, Math.max(...ys) - Math.min(...ys));
  const [cx, cy] = [(Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2];
  return { x: cx - w * 0.6, y: cy - h * 0.6, w: w * 1.2, h: h * 1.2 };
}

/** Sucht eine Adresse bei OpenStreetMap. Nur auf Knopfdruck, nie beim Tippen. */
export async function findAddress(address: string): Promise<{ lat: number; lon: number } | undefined> {
  const res = await fetch(`${SEARCH}?${new URLSearchParams({ q: address, format: 'jsonv2', limit: '1' })}`);
  if (!res.ok) throw new Error('Die Adresssuche antwortet gerade nicht.');
  const [hit] = (await res.json()) as { lat: string; lon: string }[];
  return hit && { lat: Number(hit.lat), lon: Number(hit.lon) };
}
