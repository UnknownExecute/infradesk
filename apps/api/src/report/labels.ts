import { deviceType, placeName, type Doc } from '@infradesk/model';
import { encode } from 'uqr';
import { INK, SOFT, clip, finish, newDocument } from './pdf';

const MM = 72 / 25.4;

/** Maße in Millimetern. `sheet` ist die Seite, bei Etikettendruckern ein einzelnes Etikett. */
export const LABEL_FORMATS = {
  'a4-24': { sheet: [210, 297], cols: 3, rows: 8, w: 70, h: 37 },
  'a4-8': { sheet: [210, 297], cols: 2, rows: 4, w: 105, h: 74 },
  'roll-62': { sheet: [62, 29], cols: 1, rows: 1, w: 62, h: 29 },
  'roll-89': { sheet: [89, 36], cols: 1, rows: 1, w: 89, h: 36 },
} as const;
export type LabelFormat = keyof typeof LABEL_FORMATS;

export interface LabelInput {
  tenantId: string;
  doc: Doc;
  /** Schränke und Geräte */
  ids: string[];
  format: LabelFormat;
  skip: number;
  origin: string;
}

/** Öffnet das Objekt in InfraDesk, wenn man es mit dem Handy scannt */
export const labelUrl = (origin: string, tenantId: string, id: string) => `${new URL(origin).origin}/#ansehen=${tenantId}/${encodeURIComponent(id)}`;

function label(doc: Doc, id: string) {
  const device = doc.devices.find((d) => d.id === id);
  const item = doc.items.find((i) => i.id === (device?.itemId ?? id));
  if (!item) return undefined;
  const where = placeName(doc, item);
  if (!device) return { name: item.name, lines: [where, item.rack && `Schrank, ${item.rack.units} HE`] };
  return { name: device.name, lines: [deviceType(device.typeId).model, [item.name !== device.name && item.name, device.unit !== undefined && `HE ${device.unit}`].filter(Boolean).join(', '), where] };
}

function qr(pdf: PDFKit.PDFDocument, text: string, x: number, y: number, size: number) {
  const { data } = encode(text, { ecc: 'M', border: 0 });
  const m = size / data.length;
  // Zusammenhängende Felder einer Zeile in einem Stück, sonst entstehen beim Druck feine Lücken
  data.forEach((row, r) => {
    for (let c = 0; c < row.length; c++) {
      if (!row[c]) continue;
      const from = c;
      while (row[c + 1]) c++;
      pdf.rect(x + from * m, y + r * m, (c - from + 1) * m, m * 1.02);
    }
  });
  pdf.fill('#000000');
}

export async function buildLabels({ tenantId, doc, ids, format, skip, origin }: LabelInput): Promise<Buffer> {
  const f = LABEL_FORMATS[format];
  const pdf = newDocument({ info: { Title: `Etiketten ${doc.company}`, Creator: 'InfraDesk' } });
  const [sw, sh] = [f.sheet[0] * MM, f.sheet[1] * MM];
  const [w, h] = [f.w * MM, f.h * MM];
  const perPage = f.cols * f.rows;
  const [ox, oy] = [(sw - f.cols * w) / 2, (sh - f.rows * h) / 2];
  const single = perPage === 1;
  let n = single ? 0 : skip % perPage;
  let fresh = true;
  for (const id of ids) {
    const l = label(doc, id);
    if (!l) continue;
    if (fresh || n % perPage === 0) pdf.addPage({ size: [sw, sh], margin: 0 });
    fresh = false;
    const pos = n++ % perPage;
    const pad = (single ? 2.5 : 5) * MM;
    const x = ox + (pos % f.cols) * w + pad;
    const y = oy + Math.floor(pos / f.cols) * h + pad;
    const size = Math.min(h - 2 * pad, w * 0.37);
    const top = y + (h - 2 * pad - size) / 2;
    qr(pdf, labelUrl(origin, tenantId, id), x, top, size);
    // Rechts vom Code braucht der Scanner etwas Rand
    const tx = x + size + 3.5 * MM;
    const tw = w - 2 * pad - size - 3.5 * MM;
    let big = Math.min(h / 7, 20);
    const small = Math.max(6, Math.min(h / 13, 10));
    // Lange Wörter wie „Netzwerkschrank“ kleiner setzen statt mitten im Wort umbrechen
    const longest = Math.max(...l.name.split(/\s+/).map((x) => pdf.font('bold').fontSize(big).widthOfString(x)));
    big = Math.max(big * Math.min(1, (tw - 1) / longest), 6);
    pdf.fontSize(big);
    const height = Math.min(pdf.heightOfString(l.name, { width: tw }), big * 2.4);
    const lines = [...l.lines, doc.company].filter(Boolean) as string[];
    let ty = top + Math.max(0, (size - height - 3 - lines.length * small * 1.3) / 2);
    pdf.fillColor(INK).text(l.name, tx, ty, { width: tw, height, ellipsis: true });
    ty += height + 3;
    pdf.font('regular').fontSize(small).fillColor(SOFT);
    for (const line of lines) {
      pdf.text(clip(pdf, line, tw), tx, ty, { lineBreak: false });
      ty += small * 1.3;
    }
  }
  if (fresh) pdf.addPage({ size: [sw, sh], margin: 0 });
  return finish(pdf);
}
