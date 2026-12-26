import { deviceLabel } from './graph';
import { siteById } from './sites';
import { COMPANY, type Doc, type FileEntry } from './types';

/** Größte Datei in Bytes */
export const FILE_LIMIT = 25 * 1024 * 1024;

export const isPhoto = (f: Pick<FileEntry, 'type'>) => f.type === 'jpeg' || f.type === 'png';

export const filesOf = (doc: Doc, targetId: string) => doc.files.filter((f) => f.targetId === targetId);

/** Name von allem, wozu Fotos und Dokumente gehören können */
export function fileTarget(doc: Doc, id: string) {
  if (id === COMPANY) return 'Ganze Firma';
  const device = doc.devices.find((d) => d.id === id);
  return device ? deviceLabel(doc, device) : ([...doc.items, ...doc.services].find((x) => x.id === id) ?? siteById(doc, id))?.name ?? 'unbekannt';
}

export const fileSize = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
