import { RACK_W, UNIT, cableAt, deviceType, portId, roomOf, type Category, type Device, type Doc, type Item, type Opening } from '@infradesk/model';
import { INK, SOFT, clip } from './pdf';

type Pdf = PDFKit.PDFDocument;
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const FLOOR = { oak: '#f6ecdc', carpet: '#e6ebea', tile: '#f6f6f3', concrete: '#f1f1ef' } as const;
const WALL = 12;
const WOOD = '#fbfaf7';
const EDGE = '#a9a498';
const CHAIR = '#59656a';

/* ---------- Raumplan ---------- */

function drawItem(doc: Pdf, i: Item) {
  const [x, y] = [-i.w / 2, -i.h / 2];
  const box = (r: number, fill: string, edge: string) => doc.roundedRect(x, y, i.w, i.h, r).lineWidth(1.6).fillAndStroke(fill, edge);
  switch (i.kind) {
    case 'desk':
      doc.roundedRect(-22, i.h / 2 + 6, 44, 38, 13).fill(CHAIR);
      box(4, WOOD, EDGE);
      doc.roundedRect(-34, y + 10, 68, 8, 2).fill('#30373a');
      return;
    case 'outlet':
      return box(2, '#ffffff', INK);
    case 'ap':
      doc.circle(0, 0, i.w / 2).lineWidth(1.6).fillAndStroke('#ffffff', INK);
      return doc.path('M-6 1a8.5 8.5 0 0 1 12 0M-3.4 4a4.8 4.8 0 0 1 6.8 0').lineWidth(1.8).strokeColor('#14794a').stroke();
    case 'rack':
      box(3, '#24292b', '#0e1011');
      return doc.roundedRect(x + 7, y + 7, i.w - 14, i.h - 22, 2).fill('#454e52');
    case 'gateway':
      return box(5, '#24292b', '#0e1011');
    case 'printer':
      box(5, '#e4e7e7', '#7d8587');
      return doc.roundedRect(x + 8, y + 8, i.w - 16, i.h * 0.45, 2).fill('#4d5659');
    case 'table':
      return box(Math.min(16, i.h / 2), WOOD, EDGE);
    case 'sofa':
      return box(12, '#8b999f', '#5b6c74');
    case 'plant':
      return doc.circle(0, 0, i.w / 2 - 6).fill('#7fb08f');
    case 'tv':
      return box(2, '#30373a', '#17191a');
    default:
      return box(2, WOOD, EDGE);
  }
}

function drawOpening(doc: Pdf, o: Opening) {
  const half = o.len / 2;
  doc.save().translate(o.x, o.y);
  if (o.dir === 'v') doc.rotate(90);
  doc.rect(-half, -WALL / 2 - 0.5, o.len, WALL + 1).fill('#ffffff');
  if (o.kind === 'window') {
    doc.rect(-half, -3, o.len, 6).fill('#a9d2e4');
    doc.path(`M${-half} ${-WALL / 2}V${WALL / 2}M${half} ${-WALL / 2}V${WALL / 2}`).lineWidth(1.6).strokeColor(INK).stroke();
  } else {
    const hinge = o.flip & 1 ? 1 : -1;
    const side = o.flip & 2 ? 1 : -1;
    doc.path(`M${-hinge * half} 0A${o.len} ${o.len} 0 0 ${hinge * side > 0 ? 0 : 1} ${hinge * half} ${side * o.len}`).lineWidth(1.2).strokeColor('#9ba1a2').stroke();
    doc.moveTo(hinge * half, 0).lineTo(hinge * half, side * o.len).lineWidth(4).strokeColor(INK).stroke();
  }
  doc.restore();
}

/** Beschriftung mit fester Schriftgröße, waagrecht und mittig unter einem Punkt */
function caption(doc: Pdf, text: string, x: number, y: number, size: number, width: number, color = INK, font = 'semibold') {
  doc.font(font).fontSize(size);
  const line = clip(doc, text, width);
  const w = doc.widthOfString(line);
  doc.save().fillOpacity(0.82).roundedRect(x - w / 2 - 1.5, y - 0.6, w + 3, size + 1.4, 1.5).fill('#ffffff').restore();
  doc.fillColor(color).text(line, x - w / 2, y, { lineBreak: false });
}

/** Zeichnet den Grundriss eines Standorts in das Feld. `plan` enthält nur dessen Räume und Möbel. */
export function drawPlan(doc: Pdf, plan: Doc, at: Box) {
  const boxes = [
    ...plan.rooms,
    ...plan.items.map((i) => {
      const r = Math.max(i.w, i.h) / 2;
      return { x: i.x - r, y: i.y - r, w: 2 * r, h: 2 * r };
    }),
  ];
  const [x1, y1] = [Math.min(...boxes.map((b) => b.x)) - WALL, Math.min(...boxes.map((b) => b.y)) - WALL];
  const [x2, y2] = [Math.max(...boxes.map((b) => b.x + b.w)) + WALL, Math.max(...boxes.map((b) => b.y + b.h)) + WALL];
  const k = Math.min(at.w / (x2 - x1), (at.h - 20) / (y2 - y1), 1);
  const ox = at.x + (at.w - (x2 - x1) * k) / 2;
  const px = (x: number) => ox + (x - x1) * k;
  const py = (y: number) => at.y + (y - y1) * k;

  doc.save().translate(px(0), py(0)).scale(k);
  for (const r of plan.rooms) doc.rect(r.x, r.y, r.w, r.h).fill(FLOOR[r.floor]);
  for (const r of plan.rooms) doc.rect(r.x, r.y, r.w, r.h).lineWidth(WALL).strokeColor(INK).stroke();
  for (const o of plan.openings) drawOpening(doc, o);
  for (const i of plan.items) {
    doc.save().translate(i.x, i.y).rotate(i.rot);
    drawItem(doc, i);
    doc.restore();
  }
  doc.restore();

  // Raumnamen stehen in der Ecke, in der am wenigsten im Weg ist
  const area = (x: number, y: number, w: number, h: number): Box => ({ x: px(x - w / 2), y: py(y - h / 2), w: w * k, h: h * k });
  const busy: Box[] = [
    ...plan.items.map((i) => (i.rot % 180 ? area(i.x, i.y, i.h, i.w) : area(i.x, i.y, i.w, i.h))),
    ...plan.items.filter((i) => i.kind === 'outlet').map((i) => ({ x: px(i.x) - 13, y: py(i.y) - 9, w: 26, h: 18 })),
    // Stuhl vor dem Tisch
    ...plan.items.filter((i) => i.kind === 'desk').map((i) => {
      const r = (i.rot * Math.PI) / 180;
      return area(i.x - Math.sin(r) * (i.h / 2 + 25), i.y + Math.cos(r) * (i.h / 2 + 25), 44, 44);
    }),
    ...plan.openings.filter((o) => o.kind === 'door').map((o) => {
      const side = (o.flip & 2 ? 0.5 : -0.5) * o.len;
      return o.dir === 'h' ? area(o.x, o.y + side, o.len, o.len) : area(o.x - side, o.y, o.len, o.len);
    }),
  ];
  for (const r of plan.rooms) {
    const pad = (WALL / 2) * k + 4;
    const width = r.w * k - 2 * pad;
    if (width < 16) continue;
    const size = `${((r.w * r.h) / 10000).toFixed(1).replace('.', ',')} m²`;
    const name = clip(doc.font('bold').fontSize(8), r.name, width);
    const box = { w: Math.max(doc.widthOfString(name), 24), h: 18 };
    const [right, low] = [px(r.x + r.w) - pad - box.w, py(r.y + r.h) - pad - box.h];
    const corners = [{ x: px(r.x) + pad, y: py(r.y) + pad }, { x: right, y: py(r.y) + pad }, { x: px(r.x) + pad, y: low }, { x: right, y: low }];
    const overlap = (c: { x: number; y: number }) =>
      busy.reduce((n, o) => n + Math.max(0, Math.min(c.x + box.w, o.x + o.w) - Math.max(c.x, o.x)) * Math.max(0, Math.min(c.y + box.h, o.y + o.h) - Math.max(c.y, o.y)), 0);
    const at = corners.reduce((best, c) => (overlap(c) < overlap(best) - 0.01 ? c : best));
    doc.fillColor(INK).text(name, at.x, at.y, { lineBreak: false });
    doc.font('regular').fontSize(6.5).fillColor(SOFT).text(clip(doc, size, width), at.x, at.y + 9.5, { lineBreak: false });
  }
  for (const i of plan.items) {
    if (['table', 'sofa', 'plant', 'cabinet', 'kitchen'].includes(i.kind)) continue;
    const person = plan.people.find((p) => p.id === i.personId);
    const turned = i.rot % 180 !== 0;
    const half = ((turned ? i.w : i.h) / 2) * k;
    if (i.kind === 'outlet') {
      // Die Beschriftung einer Dose steht im Raum, nicht auf der Wand
      const room = roomOf(plan, i);
      const side = room ? { x: Math.sign(room.x + room.w / 2 - i.x), y: Math.sign(room.y + room.h / 2 - i.y) } : { x: 1, y: 1 };
      const reach = doc.font('regular').fontSize(4.8).widthOfString(i.name) / 2 + 3 + (i.h / 2) * k;
      if (turned) caption(doc, i.name, px(i.x) + side.x * reach, py(i.y) - 2.4, 4.8, 60, SOFT, 'regular');
      else caption(doc, i.name, px(i.x), side.y < 0 ? py(i.y) - half - 7 : py(i.y) + half + 1, 4.8, 60, SOFT, 'regular');
    }
    else if (i.kind === 'desk') caption(doc, person?.name ?? i.name, px(i.x), py(i.y) - 1, 6.2, Math.max(i.w * k, 44), person ? INK : SOFT);
    else caption(doc, i.name, px(i.x), py(i.y) + half + 1.5, 5.8, 80);
  }

  // Maßstab
  const meters = [1, 2, 5, 10, 20, 50, 100].find((m) => m * 100 * k > 60) ?? 100;
  const y = py(y2) + 8;
  const len = meters * 100 * k;
  doc.path(`M${ox} ${y}v5h${len}v-5`).lineWidth(1).strokeColor(INK).stroke();
  doc.font('regular').fontSize(7).fillColor(SOFT).text(`${meters} m`, ox + len + 5, y - 1, { lineBreak: false });
}

export const planIsEmpty = (plan: Doc) => !plan.rooms.length && !plan.items.length;
export const planIsWide = (plan: Doc) => {
  const xs = plan.rooms.flatMap((r) => [r.x, r.x + r.w]).concat(plan.items.map((i) => i.x));
  const ys = plan.rooms.flatMap((r) => [r.y, r.y + r.h]).concat(plan.items.map((i) => i.y));
  return Math.max(...xs) - Math.min(...xs) >= Math.max(...ys) - Math.min(...ys);
};

/* ---------- Schrank ---------- */

const FACE: Partial<Record<Category, string>> = {
  patch: '#3b4347', switch: '#2f4858', router: '#5b3a2e', firewall: '#6b2b2b', controller: '#2f4858', server: '#30373a', nas: '#3a3f55', ups: '#2c3a30', pdu: '#2b2f31', blank: '#1d2224', 'cable-guide': '#1d2224',
};
const FRAME = 24;
export const rackScale = (units: number, w: number, h: number) => Math.min(w / (RACK_W + 2 * FRAME), h / (units * UNIT + 40));
export const inRack = (doc: Doc, rack: Item) => doc.devices.filter((d) => d.itemId === rack.id && d.unit !== undefined).sort((a, b) => b.unit! - a.unit!);

/** Vorderseite des Schranks im richtigen Maßstab. Belegte Ports haben die Farbe ihres Kabels. */
export function drawRack(doc: Pdf, plan: Doc, rack: Item, at: Box) {
  const units = rack.rack!.units;
  const k = rackScale(units, at.w, at.h);
  const h = units * UNIT;
  doc.save().translate(at.x + FRAME * k, at.y + 20 * k).scale(k);
  doc.roundedRect(-FRAME, -20, RACK_W + 2 * FRAME, h + 40, 6).fill('#2b3134');
  doc.rect(0, 0, RACK_W, h).fill('#0c0e0f');
  for (let u = 1; u <= units; u++) {
    const y = h - u * UNIT;
    doc.moveTo(16, y).lineTo(RACK_W - 16, y).lineWidth(0.8).strokeColor('#2a3134').stroke();
    doc.font('semibold').fontSize(14).fillColor('#ffffff');
    const text = `${u}`;
    doc.text(text, -FRAME / 2 - doc.widthOfString(text) / 2, y + UNIT / 2 - 7, { lineBreak: false });
  }
  for (const d of inRack(plan, rack)) drawFace(doc, plan, d, units);
  doc.restore();
}

function drawFace(doc: Pdf, plan: Doc, d: Device, units: number) {
  const type = deviceType(d.typeId);
  const h = type.units * UNIT;
  doc.save().translate(0, (units - (d.unit! + type.units - 1)) * UNIT);
  doc.roundedRect(1, 1, RACK_W - 2, h - 2, 3).lineWidth(1).fillAndStroke(FACE[type.category] ?? '#30373a', '#59646a');
  const ports = type.ports.filter((p) => p.side === 'front');
  if (!['blank', 'cable-guide'].includes(type.category)) {
    const free = Math.min(RACK_W - 40, ...ports.map((p) => p.x - 12)) - 20;
    // Beim Patchfeld ist neben den Ports kein Platz, dort steht der Name darüber
    const above = free < 60;
    const size = above ? 9 : 17;
    doc.font('semibold').fontSize(size).fillColor('#ffffff');
    doc.text(clip(doc, d.name, above ? RACK_W - 60 : free), above ? 32 : 20, above ? 3 : h / 2 - size / 2 - 1, { lineBreak: false });
  }
  for (const p of ports) {
    const id = portId(d.id, p.key);
    const cable = cableAt(plan, id);
    doc.rect(p.x - 5.5, p.y - 5, 11, 10).lineWidth(0.8).fillAndStroke(cable?.color ?? '#0c0e0f', cable ? '#ffffff' : '#8b9599');
  }
  doc.restore();
}

/** Wie viele Ports eines Geräts belegt sind */
export const usedPorts = (plan: Doc, d: Device) => {
  const ports = deviceType(d.typeId).ports.filter((p) => p.side === 'front' || !p.through);
  return { used: ports.filter((p) => cableAt(plan, portId(d.id, p.key))).length, all: ports.length };
};

