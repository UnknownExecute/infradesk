import {
  CATEGORY_LABEL, CONTROLS, MAIN, SERVICE_LABEL, STATUS_LABEL, UNIT, TUNNEL_LABEL, addMonths, deviceLabel, deviceType, evidence, fileSize, fileTarget, isPhoto, itemOf, networkConflicts, personOf, placeName, resolvePort,
  securityStatus, securityTemplate, serviceSoftware, serviceTree, siteById, siteList, sitePlan, support, trace, tunnelEnd, tunnelName, type Cycle, type Doc, type FileEntry, type PortRef,
} from '@infradesk/model';
import { drawPlan, drawRack, inRack, planIsEmpty, planIsWide, rackScale, usedPorts } from './drawings';
import { ACCENT, BAD, GOOD, INK, LINE, SOFT, SUNK, Sheet, WARN, clip, finish, logo, newDocument, type Cell } from './pdf';

/** Kapitel, die sich einzeln weglassen lassen */
export const PARTS = {
  sites: 'Standorte und Netze', plans: 'Raumpläne', people: 'Personen und Arbeitsplätze', racks: 'Schränke', devices: 'Geräte', services: 'Dienste', cables: 'Verkabelung', maintenance: 'Wartung', files: 'Fotos und Dokumente',
} as const;
export type Part = keyof typeof PARTS;

export interface ReportInput {
  doc: Doc;
  by: string;
  today: string;
  parts: Part[];
  cycles: Record<string, Cycle[]>;
  /** Liefert den Inhalt eines Fotos */
  photo: (id: string) => Promise<Buffer>;
}

const RACK_WIDTH = 270;

/** Mehr Fotos würden den Bericht unhandlich machen */
const PHOTO_BYTES = 80 * 1024 * 1024;

const date = (iso: string) => {
  const [y, m, d] = iso.split('-');
  return `${Number(d)}.${Number(m)}.${y}`;
};
const join = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join(', ');
const hidden = (category: string) => ['blank', 'cable-guide'].includes(category);
const every = (months: number) => (months === 0 ? 'einmalig' : months === 1 ? 'monatlich' : months === 12 ? 'jährlich' : `alle ${months} Monate`);

export async function buildReport(input: ReportInput): Promise<Buffer> {
  const { doc: plan, by, today, cycles } = input;
  const doc = newDocument({ info: { Title: `IT-Dokumentation ${plan.company}`, Author: by, Creator: 'InfraDesk' } });
  const s = new Sheet(doc);
  const sites = siteList(plan);
  const many = sites.length > 1;
  const devices = plan.devices.filter((d) => !hidden(deviceType(d.typeId).category));
  const racks = plan.items.filter((i) => i.rack);
  const endOf = (x: Doc['services'][number]) => (x.product ? support(x.version, cycles[x.product], today) : undefined);

  s.page();

  const chapters: Record<Part, () => void | Promise<void>> = {
    sites() {
      s.chapter(PARTS.sites);
      s.table(
        [{ title: 'Standort', w: 3 }, { title: 'IP-Bereiche', w: 2 }, { title: 'Internet', w: 3 }],
        sites.map((x) => [
          { text: x.name, bold: true, sub: x.address },
          x.networks.join('\n'),
          plan.uplinks.filter((u) => u.siteId === x.id).map((u) => join(u.name, u.ip, u.speed, u.status !== 'up' && STATUS_LABEL[u.status])).join('\n'),
        ]),
      );
      if (plan.tunnels.length) {
        s.heading('Verbindungen zwischen den Standorten');
        const end = (id: string) => {
          const e = tunnelEnd(plan, id);
          return { text: siteById(plan, e?.siteId ?? MAIN)?.name ?? '', sub: e?.device?.name };
        };
        s.table(
          [{ title: 'Name', w: 3 }, { title: 'Von', w: 2 }, { title: 'Nach', w: 2 }, { title: 'Art', w: 1.4 }, { title: 'Zustand', w: 1.2 }],
          plan.tunnels.map((t) => [{ text: tunnelName(plan, t), bold: true }, end(t.a), end(t.b), TUNNEL_LABEL[t.type], { text: STATUS_LABEL[t.status], color: t.status === 'down' ? BAD : t.status === 'up' ? GOOD : SOFT }]),
        );
      }
      const conflicts = networkConflicts(plan);
      if (conflicts.length) {
        s.heading('Gleiche IP-Bereiche an verbundenen Standorten', 'Zwischen diesen Standorten lässt sich nicht richtig routen.');
        s.table([{ title: 'Standorte', w: 2 }, { title: 'Bereiche', w: 2 }], conflicts.map((c) => [`${c.a.name} und ${c.b.name}`, c.networks.join(' und ')]));
      }
    },

    plans() {
      const drawn = sites.map((x) => ({ site: x, plan: sitePlan(plan, x.id) })).filter((x) => !planIsEmpty(x.plan));
      drawn.forEach((x, i) => {
        const title = many ? join(x.site.name, x.plan.floor) : x.plan.floor;
        if (i === 0) s.chapter(PARTS.plans, planIsWide(x.plan));
        else s.page(planIsWide(x.plan));
        if (title) s.heading(title, undefined, 0);
        drawPlan(doc, x.plan, { x: s.left, y: s.y + 4, w: s.width, h: s.room - 4 });
      });
    },

    people() {
      if (!plan.people.length) return;
      s.chapter(PARTS.people);
      s.table(
        [{ title: 'Name', w: 2.4 }, { title: 'Kontakt', w: 2.4 }, { title: 'Platz', w: 2.6 }, { title: 'Geräte', w: 2.6 }],
        [...plan.people].sort((a, b) => a.name.localeCompare(b.name, 'de')).map((p) => {
          const desk = plan.items.find((i) => i.personId === p.id);
          return [
            { text: p.name, bold: true, sub: p.role },
            [p.phone, p.email].filter(Boolean).join('\n'),
            desk ? { text: desk.name, sub: placeName(plan, desk) } : { text: 'kein Platz', color: SOFT },
            desk ? plan.devices.filter((d) => d.itemId === desk.id).map((d) => d.name).join(', ') : '',
          ];
        }),
      );
    },

    racks() {
      racks.forEach((rack, i) => {
        const full = rack.rack!.units * UNIT * rackScale(rack.rack!.units, RACK_WIDTH, 660);
        if (i === 0) s.chapter(PARTS.racks);
        // Kleine Schränke teilen sich eine Seite
        else if (s.room < full + 80) s.page();
        else s.y += 14;
        const inside = inRack(plan, rack);
        const units = rack.rack!.units;
        const taken = inside.reduce((n, d) => n + deviceType(d.typeId).units, 0);
        s.heading(rack.name, join(placeName(plan, rack), `${units} HE`, `${units - taken} HE frei`), 0);
        const k = rackScale(units, RACK_WIDTH, s.room - 6);
        const h = (units * UNIT + 40) * k;
        const w = Math.min(RACK_WIDTH, 530 * k);
        const top = s.y + 4;
        drawRack(doc, plan, rack, { x: s.left, y: top, w, h });
        // Daneben eine Zeile je Gerät, einzeilig, damit auch 42 HE auf die Seite passen
        const x = s.left + w + 16;
        const width = s.width - w - 16;
        const list = inside.filter((d) => !hidden(deviceType(d.typeId).category));
        const step = Math.min(24, h / Math.max(1, list.length));
        list.forEach((d, n) => {
          const y = top + n * step;
          const type = deviceType(d.typeId);
          doc.font('semibold').fontSize(8.5).fillColor(SOFT).text(`${d.unit}`, x, y, { lineBreak: false });
          doc.fillColor(INK).text(clip(doc, d.name, width - 22), x + 22, y, { lineBreak: false });
          if (step >= 20) {
            const { used, all } = usedPorts(plan, d);
            doc.font('regular').fontSize(7.5).fillColor(SOFT).text(clip(doc, join(type.model, d.ip, all > 0 && `${used} von ${all} Ports`), width - 22), x + 22, y + 10, { lineBreak: false });
          }
        });
        s.y = top + h;
      });
    },

    devices() {
      if (!devices.length) return;
      s.chapter(PARTS.devices);
      const groups = [...new Set(devices.map((d) => CATEGORY_LABEL[deviceType(d.typeId).category]))];
      for (const group of groups) {
        const list = devices.filter((d) => CATEGORY_LABEL[deviceType(d.typeId).category] === group);
        // Dosen haben außer Name und Ort nichts zu sagen, sie stehen im Raumplan und in der Verkabelung
        if (group === CATEGORY_LABEL.outlet) continue;
        s.heading(`${group} (${list.length})`);
        s.table(
          [{ title: 'Name', w: 2.6 }, { title: 'Modell', w: 2.1 }, { title: 'IP und MAC', w: 2 }, { title: 'Seriennummer', w: 2 }, { title: 'Ort', w: 2.2 }, { title: 'Gekauft', w: 1.2 }],
          list.map((d) => {
            const type = deviceType(d.typeId);
            const item = itemOf(plan, d);
            return [
              { text: d.name, bold: true, sub: [personOf(plan, d)?.name, d.note].filter(Boolean).join('\n') },
              { text: type.model, sub: type.vendor === 'Standard' ? undefined : type.vendor },
              { text: d.ip ?? '', sub: d.mac },
              { text: d.serial ?? '', sub: d.firmware && `Firmware ${d.firmware}` },
              { text: (item && placeName(plan, item)) ?? '', sub: item && join(item.name !== d.name && item.name, d.unit !== undefined && `HE ${d.unit}`) },
              d.bought ? date(d.bought) : '',
            ];
          }),
        );
      }
    },

    services() {
      if (!plan.services.length) return;
      s.chapter(PARTS.services);
      for (const d of plan.devices) {
        const tree = serviceTree(plan, d.id);
        if (!tree.length) continue;
        s.heading(d.name, join(d.ip, itemOf(plan, d)?.name));
        s.table(
          [{ title: 'Name', w: 3 }, { title: 'Software', w: 2 }, { title: 'Updates bis', w: 1.6 }, { title: 'Adresse', w: 1.8 }, { title: 'Verantwortlich', w: 1.8 }, { title: 'Sicherung', w: 2 }],
          tree.map(({ service: x, depth }) => {
            const end = endOf(x);
            const until = end?.until && date(end.until);
            return [
              { text: x.name, bold: true, sub: SERVICE_LABEL[x.kind], indent: depth * 9 },
              serviceSoftware(x),
              end?.state === 'ended' ? { text: until ? `beendet ${until}` : 'beendet', color: BAD } : { text: until ?? (end ? 'laufend' : ''), color: end?.state === 'soon' ? WARN : INK },
              [x.ip, x.port].filter(Boolean).join(':'),
              plan.people.find((p) => p.id === x.ownerId)?.name ?? '',
              x.backup ?? '',
            ];
          }),
        );
      }
    },

    cables() {
      if (!plan.cables.length) return;
      const fixed = (p?: PortRef) => p?.def.side === 'rear' && !!p.def.through;
      const name = (p?: PortRef): Cell => ({ text: p ? deviceLabel(plan, p.device) : '', sub: p && p.def.key !== 'lan' ? `Port ${p.def.label}` : undefined });
      const rows = plan.cables.map((c) => ({ c, a: resolvePort(plan, c.a), b: resolvePort(plan, c.b) }));
      const loose = rows.filter((r) => !fixed(r.a) && !fixed(r.b));
      s.chapter(PARTS.cables);
      s.text(`${rows.length} Kabel, davon ${rows.length - loose.length} fest verlegt. Fest verlegte Leitungen stehen nicht einzeln in der Liste, die Strecke führt durch sie hindurch.`, SOFT);
      s.table(
        [{ title: 'Von', w: 2.6 }, { title: 'Nach', w: 2.6 }, { title: 'Gesamte Strecke', w: 3.2 }, { title: 'Kabel', w: 1.4 }, { title: 'Beschriftung', w: 1.4 }],
        loose.map(({ c, a, b }) => {
          const { ports } = trace(plan, c.a);
          const ends = [ports[0]!, ports.at(-1)!].map((p) => resolvePort(plan, p));
          return [
            { ...name(a), bold: true, dot: c.color },
            name(b),
            ends.map((e) => (e ? deviceLabel(plan, e.device) : '')).join(' bis '),
            { text: c.type, sub: c.length === undefined ? undefined : `${`${c.length}`.replace('.', ',')} m` },
            c.label ?? '',
          ];
        }),
      );
    },

    maintenance() {
      s.chapter(PARTS.maintenance);
      const tasks = [...plan.tasks].sort((a, b) => a.due.localeCompare(b.due));
      s.heading('Geplant');
      if (tasks.length)
        s.table(
          [{ title: 'Fällig', w: 1.1 }, { title: 'Aufgabe', w: 3.6 }, { title: 'Objekt', w: 2.4 }, { title: 'Wie oft', w: 1.3 }],
          tasks.map((t) => [
            { text: date(t.due), color: t.due < today ? BAD : INK, bold: t.due < today, sub: t.due < today ? 'überfällig' : undefined },
            { text: t.title, bold: true, sub: annex(t.template) },
            fileTarget(plan, t.targetId),
            every(t.everyMonths),
          ]),
        );
      else s.text('Nichts geplant.', SOFT);

      const status = securityStatus(plan, today).filter((x) => x.state !== 'none');
      s.heading('Sicherheitsaufgaben', 'Angelehnt an Anhang A der ISO/IEC 27001:2022.');
      s.table(
        [{ title: 'Aufgabe', w: 3 }, { title: 'Punkt in Anhang A', w: 3 }, { title: 'Zuletzt', w: 1.3 }, { title: 'Stand', w: 1.5 }],
        status.map((x) => [
          { text: x.template.title, bold: true, sub: every(x.template.everyMonths) },
          x.template.controls.map((c) => `A ${c} ${CONTROLS[c]}`).join('\n'),
          { text: x.last ? date(x.last.date) : 'noch nie', color: x.last ? INK : SOFT, sub: x.last?.check?.result === 'issues' ? 'mit Mängeln' : undefined },
          x.state === 'ok' ? { text: 'im Plan', color: GOOD } : x.state === 'overdue' ? { text: 'überfällig', color: BAD } : { text: 'nicht eingeplant', color: WARN },
        ]),
      );

      const from = addMonths(today, -12);
      const done = evidence(plan, from, today);
      s.heading('Erledigt', `${date(from)} bis ${date(today)}`);
      if (done.length)
        s.table(
          [{ title: 'Datum', w: 1.1 }, { title: 'Was', w: 4 }, { title: 'Objekt', w: 2.2 }, { title: 'Ergebnis', w: 1.5 }, { title: 'Person', w: 1.6 }],
          done.map((h) => {
            const open = h.check?.steps.filter((x) => !x.done).map((x) => x.text) ?? [];
            return [
              date(h.date),
              { text: h.text, sub: [annex(h.check?.template), open.length > 0 && `Offen: ${open.join(', ')}`].filter(Boolean).join('\n') },
              h.target ?? fileTarget(plan, h.targetId),
              h.check ? (h.check.result === 'ok' ? 'in Ordnung' : { text: 'Mängel gefunden', color: BAD }) : '',
              h.by,
            ];
          }),
        );
      else s.text('In diesem Zeitraum ist nichts eingetragen.', SOFT);
    },

    async files() {
      if (!plan.files.length) return;
      s.chapter(PARTS.files);
      let left = PHOTO_BYTES;
      let dropped = 0;
      const targets = [...new Set(plan.files.map((f) => f.targetId))].map((id) => ({ id, name: fileTarget(plan, id) })).sort((a, b) => a.name.localeCompare(b.name, 'de'));
      for (const { id, name } of targets) {
        const files = plan.files.filter((f) => f.targetId === id);
        const photos = files.filter(isPhoto);
        const papers = files.filter((f) => !isPhoto(f));
        const item = plan.items.find((i) => i.id === (plan.devices.find((d) => d.id === id)?.itemId ?? id));
        s.heading(name, item && placeName(plan, item), photos.length ? 190 : 50);
        for (let i = 0; i < photos.length; i += 2) {
          const pair: { file: FileEntry; image?: PDFKit.Mixins.ImageSrc }[] = [];
          for (const file of photos.slice(i, i + 2)) {
            if (file.size > left) {
              dropped++;
              continue;
            }
            left -= file.size;
            pair.push({ file, image: await open(file) });
          }
          if (pair.length) photoRow(pair);
        }
        if (papers.length)
          s.table([{ title: 'Dokument', w: 4 }, { title: 'Notiz', w: 3 }, { title: 'Größe', w: 1 }, { title: 'Datum', w: 1.2 }], papers.map((f) => [{ text: f.name, bold: true }, f.note ?? '', fileSize(f.size), date(f.date)]));
      }
      s.text(join(plan.files.some((f) => !isPhoto(f)) && 'Dokumente liegen in InfraDesk und sind hier nur aufgeführt.') + (dropped ? ` ${dropped} Fotos fehlen hier, weil der Bericht sonst zu groß wäre.` : ''), SOFT);
    },
  };

  /** Ein beschädigtes Bild darf nicht den ganzen Bericht verhindern */
  const open = async (file: FileEntry) => {
    try {
      return (doc as unknown as { openImage(data: Buffer): PDFKit.Mixins.ImageSrc }).openImage(await input.photo(file.id));
    } catch {
      return undefined;
    }
  };
  const photoRow = (pair: { file: FileEntry; image?: PDFKit.Mixins.ImageSrc }[]) => {
    const gap = 14;
    const w = (s.width - gap) / 2;
    const h = 176;
    s.need(h + 30);
    pair.forEach(({ file, image }, i) => {
      const x = s.left + i * (w + gap);
      doc.rect(x, s.y, w, h).fill(SUNK);
      if (image) doc.image(image, x, s.y, { fit: [w, h], align: 'center', valign: 'center' });
      else doc.font('regular').fontSize(8.5).fillColor(SOFT).text('Dieses Bild lässt sich nicht anzeigen.', x + 10, s.y + 10, { width: w - 20 });
      doc.font('regular').fontSize(8).fillColor(INK).text(clip(doc, file.note || file.name, w), x, s.y + h + 4, { lineBreak: false });
      doc.fontSize(7.5).fillColor(SOFT).text(clip(doc, join(date(file.date), file.by), w), x, s.y + h + 14, { lineBreak: false });
    });
    s.y += h + 32;
  };
  const annex = (id?: string) => {
    const t = securityTemplate(id);
    return t && `Anhang A ${t.controls.join(', ')}`;
  };

  for (const part of Object.keys(PARTS) as Part[]) if (input.parts.includes(part)) await chapters[part]();

  cover();
  s.footers(`${plan.company}, IT-Dokumentation vom ${date(today)}`);
  return finish(doc);

  /** Kommt zuletzt, weil erst jetzt die Seitenzahlen feststehen */
  function cover() {
    doc.switchToPage(0);
    const { left, width } = s;
    logo(doc, left, 42, 34);
    doc.font('semibold').fontSize(13).fillColor(SOFT).text('IT-Dokumentation', left, 150, { lineBreak: false });
    doc.font('bold').fontSize(34).fillColor(INK).text(plan.company, left, 170, { width, height: 120, ellipsis: true, lineGap: -2 });
    doc.font('regular').fontSize(10.5).fillColor(SOFT).text(`Stand ${date(today)}, erstellt von ${by}`, left, doc.y + 6, { width });

    let y = doc.y + 26;
    const stats: [number, string, string][] = [
      [sites.length, 'Standort', 'Standorte'], [racks.length, 'Schrank', 'Schränke'], [devices.length, 'Gerät', 'Geräte'], [plan.services.length, 'Dienst', 'Dienste'], [plan.people.length, 'Person', 'Personen'], [plan.cables.length, 'Kabel', 'Kabel'],
    ];
    const w = width / stats.length;
    stats.forEach(([n, one, more], i) => {
      doc.font('bold').fontSize(22).fillColor(INK).text(`${n}`, left + i * w, y, { lineBreak: false });
      doc.font('regular').fontSize(9).fillColor(SOFT).text(n === 1 ? one : more, left + i * w, y + 26, { lineBreak: false });
    });
    y += 62;

    const count = (n: number, one: string, more: string) => (n ? [n === 1 ? one : more.replace('#', `${n}`)] : []);
    const ended = plan.services.filter((x) => endOf(x)?.state === 'ended').map((x) => x.name);
    const alerts = [
      ...count(plan.tasks.filter((t) => t.due < today).length, 'Eine Wartung ist überfällig.', '# Wartungen sind überfällig.'),
      ...(ended.length ? [`Keine Sicherheitsupdates mehr: ${ended.join(', ')}`] : []),
      ...count(plan.tunnels.filter((t) => t.status === 'down').length, 'Eine Verbindung zwischen Standorten ist gestört.', '# Verbindungen zwischen Standorten sind gestört.'),
      ...count(networkConflicts(plan).length, 'Zwei verbundene Standorte nutzen denselben IP-Bereich.', '#-mal nutzen verbundene Standorte denselben IP-Bereich.'),
    ];
    if (alerts.length) {
      doc.font('regular').fontSize(10);
      const lines = alerts.map((a) => ({ a, h: Math.min(doc.heightOfString(a, { width: width - 44 }), 36) }));
      const h = lines.reduce((n, l) => n + l.h + 4, 38);
      doc.roundedRect(left, y, width, h, 8).fill('#fff0ec');
      doc.font('semibold').fontSize(11).fillColor(INK).text('Das braucht Aufmerksamkeit', left + 16, y + 13, { lineBreak: false });
      let at = y + 31;
      for (const l of lines) {
        doc.circle(left + 19, at + 5.5, 2.2).fill(ACCENT);
        doc.font('regular').fontSize(10).fillColor(INK).text(l.a, left + 28, at, { width: width - 44, height: l.h, ellipsis: true });
        at += l.h + 4;
      }
      y += h + 24;
    }

    doc.font('semibold').fontSize(12).fillColor(INK).text('Inhalt', left, y, { lineBreak: false });
    y += 22;
    for (const c of s.chapters) {
      doc.font('regular').fontSize(10.5).fillColor(INK).text(c.title, left, y, { lineBreak: false });
      const page = `${c.page}`;
      doc.text(page, left + width - doc.widthOfString(page), y, { lineBreak: false });
      doc.goTo(left, y - 3, width, 18, c.dest);
      doc.moveTo(left, y + 16).lineTo(left + width, y + 16).lineWidth(0.5).strokeColor(LINE).stroke();
      y += 22;
    }
  }
}
