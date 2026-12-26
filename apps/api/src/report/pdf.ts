import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';

export const INK = '#17191a';
export const SOFT = '#5a6062';
export const LINE = '#d5d8d7';
export const SUNK = '#f0f1f0';
export const ACCENT = '#ff4a1c';
export const BAD = '#c21d2e';
export const WARN = '#8a5a00';
export const GOOD = '#14794a';

const require = createRequire(import.meta.url);
const font = (name: string) => require.resolve(`@expo-google-fonts/archivo/${name}.ttf`);

export function newDocument(options: PDFKit.PDFDocumentOptions) {
  const doc = new PDFDocument({ lang: 'de-AT', bufferPages: true, autoFirstPage: false, ...options });
  doc.registerFont('regular', font('400Regular/Archivo_400Regular'));
  doc.registerFont('semibold', font('600SemiBold/Archivo_600SemiBold'));
  doc.registerFont('bold', font('700Bold/Archivo_700Bold'));
  return doc;
}

export function finish(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    doc.on('data', (p: Buffer) => parts.push(p));
    doc.on('end', () => resolve(Buffer.concat(parts)));
    doc.on('error', reject);
    doc.end();
  });
}

/** Kürzt einen einzeiligen Text mit … auf die Breite. Schrift und Größe müssen gesetzt sein. */
export function clip(doc: PDFKit.PDFDocument, text: string, width: number) {
  if (doc.widthOfString(text) <= width) return text;
  let [low, high] = [0, text.length];
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (doc.widthOfString(`${text.slice(0, mid).trimEnd()}…`) <= width) low = mid;
    else high = mid - 1;
  }
  return `${text.slice(0, low).trimEnd()}…`;
}

export interface Cell {
  text: string;
  /** Zweite Zeile, kleiner und grau */
  sub?: string;
  bold?: boolean;
  color?: string;
  /** Farbpunkt vor dem Text, für Kabel */
  dot?: string;
  indent?: number;
}
export interface Column {
  title: string;
  /** Anteil an der Breite */
  w: number;
}

const MARGIN = 42;
const PAD = 8;
const FOOT = 34;
const TEXT = 8.5;
const SMALL = 7.5;

/** Seiten, Überschriften und Tabellen des Berichts */
export class Sheet {
  y = 0;
  readonly chapters: { title: string; page: number; dest: string }[] = [];
  constructor(readonly doc: PDFKit.PDFDocument) {}

  readonly left = MARGIN;
  get width() {
    return this.doc.page.width - 2 * MARGIN;
  }
  get bottom() {
    return this.doc.page.height - MARGIN - FOOT / 2;
  }
  get room() {
    return this.bottom - this.y;
  }

  page(landscape = false) {
    this.doc.addPage({ size: 'A4', layout: landscape ? 'landscape' : 'portrait', margin: 0 });
    this.y = MARGIN;
  }

  /** Sorgt für Platz, notfalls auf einer neuen Seite */
  need(height: number) {
    if (this.room < height) this.page(this.doc.page.width > this.doc.page.height);
  }

  /** Neues Kapitel auf neuer Seite, mit Eintrag im Inhaltsverzeichnis und in der Seitenleiste */
  chapter(title: string, landscape = false) {
    this.page(landscape);
    const dest = `kapitel-${this.chapters.length + 1}`;
    this.chapters.push({ title, page: this.doc.bufferedPageRange().count, dest });
    this.doc.addNamedDestination(dest);
    this.doc.outline.addItem(title);
    this.doc.font('bold').fontSize(20).fillColor(INK).text(title, this.left, this.y, { width: this.width });
    this.y = this.doc.y + 12;
  }

  heading(title: string, info?: string, after = 60) {
    this.need(30 + after);
    this.y += 8;
    this.doc.font('semibold').fontSize(12).fillColor(INK).text(title, this.left, this.y, { width: this.width });
    this.y = this.doc.y + 2;
    if (info) {
      this.doc.font('regular').fontSize(TEXT).fillColor(SOFT).text(info, this.left, this.y, { width: this.width });
      this.y = this.doc.y;
    }
    this.y += 5;
  }

  text(text: string, color = INK) {
    this.doc.font('regular').fontSize(9.5);
    this.need(Math.min(this.doc.heightOfString(text, { width: this.width }), 200));
    this.doc.fillColor(color).text(text, this.left, this.y, { width: this.width });
    this.y = this.doc.y + 6;
  }

  /** Spalten ohne jeden Inhalt fallen weg, damit die anderen mehr Platz haben. */
  table(allColumns: Column[], allRows: (Cell | string)[][]) {
    const { doc } = this;
    const filled = allColumns.map((_, i) => allRows.some((r) => (typeof r[i] === 'string' ? r[i] : r[i]!.text || r[i]!.sub)));
    const columns = allColumns.filter((_, i) => filled[i]);
    const rows = allRows.map((r) => r.filter((_, i) => filled[i]));
    const sum = columns.reduce((n, c) => n + c.w, 0);
    let widths = columns.map((c) => (c.w / sum) * this.width);
    const head = () => {
      widths = columns.map((c) => (c.w / sum) * this.width);
      let x = this.left;
      doc.font('semibold').fontSize(TEXT).fillColor(INK);
      columns.forEach((c, i) => {
        doc.text(c.title, x, this.y, { width: widths[i]! - PAD, lineBreak: false });
        x += widths[i]!;
      });
      this.y += 14;
      doc.moveTo(this.left, this.y).lineTo(this.left + this.width, this.y).lineWidth(1.2).strokeColor(INK).stroke();
      this.y += 5;
    };
    this.need(60);
    head();
    for (const row of rows) {
      const cells = row.map((c): Cell => (typeof c === 'string' ? { text: c } : c));
      const inset = (c: Cell) => (c.dot ? 11 : 0) + (c.indent ?? 0);
      const measure = (c: Cell, i: number) => {
        const width = widths[i]! - PAD - inset(c);
        const main = c.text ? doc.font(c.bold ? 'semibold' : 'regular').fontSize(TEXT).heightOfString(c.text, { width }) : 0;
        return { width, main, sub: c.sub ? doc.font('regular').fontSize(SMALL).heightOfString(c.sub, { width }) : 0 };
      };
      let sizes = cells.map(measure);
      const height = Math.max(...sizes.map((s) => s.main + s.sub), 10);
      if (this.room < Math.min(height + 9, 500)) {
        this.page(doc.page.width > doc.page.height);
        head();
        sizes = cells.map(measure);
      }
      let x = this.left;
      cells.forEach((c, i) => {
        const { width, main, sub } = sizes[i]!;
        const at = x + inset(c);
        // Überlange Notizen enden am Seitenrand
        const max = this.bottom - this.y;
        if (c.dot) doc.circle(x + 3.5 + (c.indent ?? 0), this.y + 4.6, 3.2).fill(c.dot);
        if (c.text) doc.font(c.bold ? 'semibold' : 'regular').fontSize(TEXT).fillColor(c.color ?? INK).text(c.text, at, this.y, { width, height: Math.min(main + 1, max), ellipsis: true });
        if (c.sub && main < max - 10) doc.font('regular').fontSize(SMALL).fillColor(SOFT).text(c.sub, at, this.y + main, { width, height: Math.min(sub + 1, max - main), ellipsis: true });
        x += widths[i]!;
      });
      this.y = Math.min(this.y + height + 4, this.bottom);
      doc.moveTo(this.left, this.y).lineTo(this.left + this.width, this.y).lineWidth(0.5).strokeColor(LINE).stroke();
      this.y += 5;
    }
    this.y += 8;
  }

  /** Fußzeile mit Seitenzahl auf allen Seiten außer dem Deckblatt */
  footers(text: string) {
    const { doc } = this;
    const { count } = doc.bufferedPageRange();
    for (let i = 1; i < count; i++) {
      doc.switchToPage(i);
      const y = doc.page.height - MARGIN + 4;
      doc.font('regular').fontSize(SMALL).fillColor(SOFT);
      doc.text(clip(doc, text, this.width - 90), this.left, y, { lineBreak: false });
      const page = `Seite ${i + 1} von ${count}`;
      doc.text(page, this.left + this.width - doc.widthOfString(page), y, { lineBreak: false });
    }
  }
}

/** Das Zeichen von InfraDesk */
export function logo(doc: PDFKit.PDFDocument, x: number, y: number, size: number) {
  doc.save().translate(x, y).scale(size / 32);
  doc.roundedRect(0, 0, 32, 32, 7).fill(ACCENT);
  doc.path('M8 8h16v12h-4v4h-8v-4H8z').fill('#ffffff');
  doc.path('M12 11v4M16 11v4M20 11v4').lineWidth(1.8).strokeColor(ACCENT).stroke();
  doc.restore();
}
