import { fileSize, fileTarget, filesOf, isPhoto, type FileEntry } from '@infradesk/model';
import { Download, ExternalLink, FileText, Plus, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { addFiles, fileUrl } from '../model/files';
import { removeSelection, useStore } from '../model/store';
import { useStored } from '../model/sync';
import { Button, Dialog, Field, formatDate } from '../ui/kit';
import { openTarget } from './dialogs';
import { Section } from './Inspector';

/** Knopf zum Auswählen. Am Handy lässt sich damit direkt ein Foto aufnehmen. */
export function AddFiles({ targetId, label = 'Hinzufügen', compact }: { targetId: string; label?: string; compact?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const readOnly = useStore((s) => s.readOnly);
  if (readOnly) return null;
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        aria-label="Fotos und Dokumente wählen"
        onChange={async (e) => {
          const list = [...(e.target.files ?? [])];
          e.target.value = '';
          setBusy(true);
          await addFiles(targetId, list);
          setBusy(false);
        }}
      />
      <Button variant={compact ? 'ghost' : 'plain'} className={compact ? 'min-h-7 px-2' : ''} icon={<Plus size={compact ? 15 : 16} />} disabled={busy} onClick={() => input.current?.click()}>
        {busy ? 'Lädt hoch …' : label}
      </Button>
    </>
  );
}

const Photo = ({ file, className, alt = '' }: { file: FileEntry; className: string; alt?: string }) =>
  useStored(file.id) ? <img src={fileUrl(file.id)} alt={alt} loading="lazy" decoding="async" className={className} /> : null;

const open = (id: string) => useStore.setState({ fileId: id });

export function FileGrid({ files, wide }: { files: FileEntry[]; wide?: boolean }) {
  const photos = files.filter(isPhoto);
  const papers = files.filter((f) => !isPhoto(f));
  return (
    <div className="space-y-2">
      {photos.length > 0 && (
        <ul className={`grid gap-2 ${wide ? 'grid-cols-2 sm:grid-cols-4 lg:grid-cols-6' : 'grid-cols-3'}`}>
          {photos.map((f) => (
            <li key={f.id}>
              <button type="button" title={f.note || f.name} aria-label={`Foto ${f.note || f.name}`} onClick={() => open(f.id)} className="block aspect-square w-full overflow-hidden rounded-lg bg-sunk hover:ring-2 hover:ring-ink">
                <Photo file={f} className="size-full object-cover" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {papers.length > 0 && (
        <ul>
          {papers.map((f) => (
            <li key={f.id}>
              <button type="button" onClick={() => open(f.id)} className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2 text-left text-sm hover:bg-sunk">
                <FileText size={17} className="shrink-0 text-soft" />
                <span className="min-w-0 flex-1 truncate font-medium">{f.name}</span>
                <span className="shrink-0 text-soft">{fileSize(f.size)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Fotos und Dokumente eines Objekts in den Details. Dateien lassen sich auch hineinziehen. */
export function Files({ targetId }: { targetId: string }) {
  const doc = useStore((s) => s.doc);
  const files = filesOf(doc, targetId);
  const [over, setOver] = useState(false);
  return (
    <div
      className={over ? 'bg-sunk' : ''}
      onDragOver={(e) => e.dataTransfer.types.includes('Files') && (e.preventDefault(), setOver(true))}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        void addFiles(targetId, [...e.dataTransfer.files]);
      }}
    >
      <Section title="Fotos und Dokumente" action={<AddFiles targetId={targetId} compact />}>
        {files.length ? <FileGrid files={files} /> : <p className="text-sm text-soft">Noch keine. Du kannst Dateien auch hierher ziehen.</p>}
      </Section>
    </div>
  );
}

export function FileDialog({ id }: { id: string }) {
  const doc = useStore((s) => s.doc);
  const readOnly = useStore((s) => s.readOnly);
  const { update, endGesture } = useStore.getState();
  const file = doc.files.find((f) => f.id === id);
  const close = () => useStore.setState({ fileId: undefined });
  if (!file) return null;
  const change = (patch: Partial<FileEntry>, tag: string) =>
    update((d) => {
      const f = d.files.find((x) => x.id === id)!;
      Object.assign(f, patch);
      if (!f.note) delete f.note;
    }, `file-${tag}-${id}`);
  return (
    <Dialog title={isPhoto(file) ? 'Foto' : 'Dokument'} onClose={close} wide>
      <div className="space-y-4" onBlur={endGesture}>
        {isPhoto(file) && (
          <a href={fileUrl(id)} target="_blank" rel="noreferrer" title="In voller Größe öffnen" className="block rounded-lg bg-sunk">
            <Photo file={file} alt={file.note || file.name} className="mx-auto max-h-[52dvh] rounded-lg" />
          </a>
        )}
        <Field label="Name">
          <input className="field" maxLength={200} readOnly={readOnly} value={file.name} onChange={(e) => e.target.value && change({ name: e.target.value }, 'name')} />
        </Field>
        <Field label={isPhoto(file) ? 'Was ist zu sehen?' : 'Notiz'}>
          <input className="field" maxLength={1000} readOnly={readOnly} value={file.note ?? ''} onChange={(e) => change({ note: e.target.value }, 'note')} />
        </Field>
        <p className="text-sm text-soft">
          {fileTarget(doc, file.targetId)}, {formatDate(file.date)}, {file.by}, {fileSize(file.size)}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {!readOnly && (
            <Button variant="danger" icon={<Trash2 size={16} />} onClick={() => (close(), removeSelection({ type: 'file', id }))}>
              Löschen
            </Button>
          )}
          <span className="flex-1" />
          {doc.devices.some((d) => d.id === file.targetId) || doc.items.some((i) => i.id === file.targetId) ? (
            <Button onClick={() => (close(), openTarget(file.targetId))}>Im Plan zeigen</Button>
          ) : null}
          {file.type === 'pdf' && (
            <a href={fileUrl(id)} target="_blank" rel="noreferrer" className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-line px-3 text-sm font-medium hover:bg-sunk">
              <ExternalLink size={16} />
              Öffnen
            </a>
          )}
          <a href={fileUrl(id)} download={file.name} className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-line px-3 text-sm font-medium hover:bg-sunk">
            <Download size={16} />
            Herunterladen
          </a>
        </div>
      </div>
    </Dialog>
  );
}
