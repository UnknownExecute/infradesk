import { randomUUID } from 'node:crypto';
import { Inject, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { Data, FileEntry, FileType } from '@infradesk/model';
import { Db, type Query } from './db';

/** So lange lässt sich das Löschen einer Datei zurücknehmen */
const KEEP = "interval '7 days'";

/** Erkennt die Art am Inhalt. Was der Browser oder der Dateiname behauptet, zählt nicht. */
export function fileType(data: Buffer): FileType {
  if (data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'jpeg';
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (data.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  return 'other';
}

@Injectable()
export class FilesService {
  constructor(@Inject(Db) private readonly db: Db) {}

  /** Nimmt den Inhalt entgegen. Sichtbar wird die Datei erst, wenn der Plan auf sie verweist. */
  add(tenantId: string, data: Buffer): Promise<Pick<FileEntry, 'id' | 'type' | 'size'>> {
    if (!data.length) throw new UnprocessableEntityException('Diese Datei ist leer.');
    const file = { id: randomUUID(), type: fileType(data), size: data.length };
    return this.db.tenant(tenantId, async (q) => {
      await purge(q);
      await q('insert into files (tenant_id, id, type, size, data) values ($1, $2, $3, $4, $5)', [tenantId, file.id, file.type, file.size, data]);
      return file;
    });
  }

  /** Angaben zu einer Datei, die im Plan steht */
  entry(tenantId: string, id: string): Promise<FileEntry> {
    return this.db.tenant(tenantId, async (q) => {
      const [row] = await q<{ data: FileEntry }>("select data from entities where kind = 'file' and id = $1", [id]);
      if (!row) throw new NotFoundException('Diese Datei gibt es nicht.');
      return row.data;
    });
  }

  content(tenantId: string, id: string): Promise<Buffer> {
    return this.db.tenant(tenantId, async (q) => {
      const [row] = await q<{ data: Uint8Array }>('select data from files where id = $1', [id]);
      if (!row) throw new NotFoundException('Diese Datei gibt es nicht.');
      return Buffer.from(row.data.buffer, row.data.byteOffset, row.data.byteLength);
    });
  }
}

const purge = (q: Query) => q(`delete from files where removed_at < now() - ${KEEP}`);

/** Hält den Inhalt fest, sobald der Plan auf ihn verweist, und gibt ihn frei, wenn der Verweis verschwindet. */
export async function linkFile(q: Query, id: string, entry: Data | null) {
  if (!entry) {
    await q('update files set removed_at = now() where id = $1', [id]);
    return purge(q);
  }
  const [file] = await q<{ type: string; size: number }>('update files set removed_at = null where id = $1 returning type, size', [id]);
  if (!file || file.type !== entry.type || file.size !== entry.size) throw new UnprocessableEntityException(`Der Inhalt der Datei „${String(entry.name)}“ fehlt.`);
}
