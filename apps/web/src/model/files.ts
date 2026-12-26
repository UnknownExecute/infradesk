import { FILE_LIMIT, today, type Doc, type FileEntry } from '@infradesk/model';
import { ApiError, api, request } from '../api';
import { locked, parseDoc, sayLocked, useStore } from './store';
import { useSync } from './sync';

const tenant = () => useSync.getState().tenantId!;
export const fileUrl = (id: string) => `/api/tenants/${tenant()}/files/${id}`;

/** Längste Seite eines Fotos in Pixeln. Typenschilder bleiben lesbar, der Bericht bleibt handlich. */
const PHOTO = 2000;

/** Verkleinert ein Foto. Dabei fallen auch Aufnahmeort und andere Zusatzangaben des Handys weg. */
async function shrink(file: File): Promise<Blob> {
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const k = Math.min(1, PHOTO / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.width * k));
  canvas.height = Math.max(1, Math.round(image.height * k));
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return new Promise((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error())), 'image/jpeg', 0.82));
}

type Stored = Pick<FileEntry, 'id' | 'type' | 'size'>;
const send = async (tenantId: string, body: Blob) => (await (await request('POST', `/tenants/${tenantId}/files`, body)).json()) as Stored;

/** Legt Fotos und Dokumente zu einem Objekt ab. Liefert, wie viele es geschafft haben. */
export async function addFiles(targetId: string, list: File[]): Promise<number> {
  if (locked()) return sayLocked(), 0;
  const { say, userName } = useStore.getState();
  const tenantId = tenant();
  let added = 0;
  for (const file of list) {
    try {
      const photo = file.type.startsWith('image/') && file.type !== 'image/svg+xml';
      const body = photo
        ? await shrink(file).catch(() => {
            throw new Error('Dieses Bildformat kann der Browser nicht lesen. Speichere es als JPEG.');
          })
        : file;
      if (!body.size) throw new Error('Die Datei ist leer.');
      if (body.size > FILE_LIMIT) throw new Error('Die Datei ist größer als 25 MB.');
      const stored = await send(tenantId, body);
      if (tenant() !== tenantId || locked()) return added;
      const name = (photo ? file.name.replace(/\.[^.]+$/, '') + '.jpg' : file.name).slice(-200);
      useStore.getState().update((d) => void d.files.push({ ...stored, targetId, name, date: today(), by: userName }));
      added++;
    } catch (e) {
      say(`${file.name}: ${e instanceof ApiError || !(e instanceof TypeError) ? (e as Error).message : 'InfraDesk ist gerade nicht erreichbar.'}`);
    }
  }
  return added;
}

/* ---------- Sicherungsdatei ---------- */

const toBase64 = (blob: Blob) =>
  new Promise<string>((done, fail) => {
    const r = new FileReader();
    r.onload = () => done((r.result as string).split(',')[1] ?? '');
    r.onerror = () => fail(r.error);
    r.readAsDataURL(blob);
  });

const fromBase64 = (text: string) => new Blob([Uint8Array.from(atob(text), (c) => c.charCodeAt(0))]);

/** Der Plan samt Fotos und Dokumenten in einer Datei */
export async function backup(doc: Doc): Promise<Blob> {
  const parts = [JSON.stringify(doc).slice(0, -1), ',"contents":{'];
  for (const [i, f] of doc.files.entries()) parts.push(`${i ? ',' : ''}${JSON.stringify(f.id)}:"${await toBase64(await (await request('GET', `/tenants/${tenant()}/files/${f.id}`)).blob())}"`);
  return new Blob([...parts, '}}'], { type: 'application/json' });
}

/** Liest eine Sicherung und legt ihre Fotos und Dokumente neu ab. Liefert undefined, wenn sie ungültig ist. */
export async function readBackup(text: string): Promise<{ doc: Doc; missing: number } | undefined> {
  let raw: { contents?: Record<string, string> };
  try {
    raw = JSON.parse(text) as typeof raw;
  } catch {
    return undefined;
  }
  const doc = parseDoc(raw);
  if (!doc) return undefined;
  const tenantId = tenant();
  const here = new Set((await api<{ doc: Doc }>('GET', `/tenants/${tenantId}/plan`)).doc.files.map((f) => f.id));
  const files: FileEntry[] = [];
  for (const f of doc.files) {
    // Was dieser Kunde schon hat, muss nicht noch einmal hoch
    if (here.has(f.id)) files.push(f);
    else if (typeof raw.contents?.[f.id] === 'string') files.push({ ...f, ...(await send(tenantId, fromBase64(raw.contents[f.id]!))) });
  }
  if (tenant() !== tenantId) return undefined;
  return { doc: { ...doc, files }, missing: doc.files.length - files.length };
}
