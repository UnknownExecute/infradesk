import { siteById } from '@infradesk/model';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, CloudOff, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, stateQuery, type Tenant } from '../api';
import { useStore } from '../model/store';
import { openTenant, useSync } from '../model/sync';
import { Button, Dialog, Field, Segmented } from '../ui/kit';

type Template = 'empty' | 'demo';

const saveName = (name: string) => api<{ name: string }>('PUT', '/me', { name });

async function createTenant(name: string, template: Template) {
  const tenant = await api<Tenant>('POST', '/tenants', { name, template });
  await openTenant(tenant.id);
}

const Problem = ({ error }: { error: Error | null }) =>
  error && (
    <p role="alert" className="text-sm text-bad">
      {error.message}
    </p>
  );

function TenantFields({ name, onName, template, onTemplate }: { name: string; onName: (v: string) => void; template: Template; onTemplate: (v: Template) => void }) {
  return (
    <>
      <Field label="Name des Kunden">
        <input required maxLength={200} className="field" value={name} onChange={(e) => onName(e.target.value)} />
      </Field>
      <div>
        <span className="mb-1 block text-[13px] text-soft">Womit beginnen?</span>
        <Segmented
          label="Vorlage"
          value={template}
          onChange={onTemplate}
          options={[
            { id: 'empty', label: 'Leerer Plan' },
            { id: 'demo', label: 'Beispieldaten' },
          ]}
        />
      </div>
    </>
  );
}

/** Erster Start: eigener Name und erster Kunde */
export function Setup({ userName }: { userName?: string }) {
  const client = useQueryClient();
  const [me, setMe] = useState(userName ?? '');
  const [name, setName] = useState('');
  const [template, setTemplate] = useState<Template>('demo');
  const start = useMutation({
    mutationFn: async () => {
      const user = await saveName(me);
      useStore.setState({ userName: user.name });
      await createTenant(name, template);
      await client.invalidateQueries(stateQuery);
    },
  });
  return (
    <main className="grid min-h-full place-items-center p-6">
      <form
        className="w-full max-w-md space-y-5 rounded-2xl bg-panel p-7"
        onSubmit={(e) => {
          e.preventDefault();
          start.mutate();
        }}
      >
        <div>
          <h1 className="text-2xl font-bold [font-stretch:88%]">InfraDesk einrichten</h1>
          <p className="mt-1 text-soft">Alles bleibt auf diesem Computer.</p>
        </div>
        <Field label="Dein Name (steht im Protokoll)">
          <input autoFocus required maxLength={200} className="field" value={me} onChange={(e) => setMe(e.target.value)} />
        </Field>
        <TenantFields name={name} onName={setName} template={template} onTemplate={setTemplate} />
        <Problem error={start.error} />
        <Button type="submit" variant="solid" className="w-full" disabled={start.isPending || !me.trim() || !name.trim()}>
          Loslegen
        </Button>
      </form>
    </main>
  );
}

function NewTenantDialog({ onClose }: { onClose: () => void }) {
  const client = useQueryClient();
  const [name, setName] = useState('');
  const [template, setTemplate] = useState<Template>('empty');
  const add = useMutation({
    mutationFn: () => createTenant(name, template),
    onSuccess: onClose,
    onSettled: () => client.invalidateQueries(stateQuery),
  });
  return (
    <Dialog title="Neuer Kunde" onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <TenantFields name={name} onName={setName} template={template} onTemplate={setTemplate} />
        <Problem error={add.error} />
        <div className="flex justify-end">
          <Button type="submit" variant="solid" disabled={add.isPending || !name.trim()}>
            Anlegen
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function NameDialog({ onClose }: { onClose: () => void }) {
  const client = useQueryClient();
  const [name, setName] = useState(useStore.getState().userName);
  const save = useMutation({
    mutationFn: () => saveName(name),
    onSuccess: (user) => {
      useStore.setState({ userName: user.name });
      void client.invalidateQueries(stateQuery);
      onClose();
    },
  });
  return (
    <Dialog title="Dein Name" onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label="Steht ab jetzt im Protokoll. Ältere Einträge behalten den alten Namen.">
          <input required maxLength={200} className="field" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Problem error={save.error} />
        <div className="flex justify-end">
          <Button type="submit" variant="solid" disabled={save.isPending || !name.trim()}>
            Speichern
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function TenantMenu() {
  const company = useStore((s) => s.doc.company);
  const floor = useStore((s) => {
    const site = s.doc.sites.length > 0 && siteById(s.doc, s.siteId);
    return s.view === 'sites' ? 'Alle Standorte' : site ? site.name : s.doc.floor;
  });
  const current = useSync((s) => s.tenantId);
  const { data, refetch } = useQuery({ ...stateQuery, refetchOnWindowFocus: false });
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    void refetch();
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', esc);
    };
  }, [open, refetch]);
  const pick = (id: string) => {
    setOpen(false);
    if (id !== current) openTenant(id).catch((e: Error) => useStore.getState().say(e.message));
  };
  const entry = 'flex min-h-10 w-full items-center gap-2 rounded-lg px-3 text-left text-sm hover:bg-sunk';
  return (
    <div ref={box} className="relative mr-2 shrink-0">
      <button type="button" aria-expanded={open} aria-label={`Kunde: ${company}`} onClick={() => setOpen(!open)} className="flex items-center gap-2 rounded-lg px-2 py-1 text-left hover:bg-sunk">
        <span className="max-w-44 leading-tight max-[899px]:max-w-24">
          <span className="block truncate text-[15px] font-bold">{company}</span>
          <span className="block truncate text-[13px] text-soft">{floor}</span>
        </span>
        <ChevronDown size={16} className="text-soft" />
      </button>
      {open && (
        <div className="float absolute top-12 left-0 z-50 w-72 p-1.5">
          <ul aria-label="Kunden" className="max-h-80 overflow-y-auto">
            {data?.tenants.map((t) => (
              <li key={t.id}>
                <button type="button" aria-current={t.id === current || undefined} className={entry} onClick={() => pick(t.id)}>
                  <span className="min-w-0 flex-1 truncate">{t.id === current ? company : t.name}</span>
                  {t.id === current && <Check size={16} />}
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className={`${entry} mt-1 font-medium`} onClick={() => (setOpen(false), setAdding(true))}>
            <Plus size={16} />
            Neuer Kunde
          </button>
        </div>
      )}
      {adding && <NewTenantDialog onClose={() => setAdding(false)} />}
    </div>
  );
}

/** Meldet sich nur, wenn etwas nicht gespeichert ist. */
export function SyncStatus() {
  const status = useSync((s) => s.status);
  return (
    <span aria-live="polite" className="shrink-0 text-sm">
      {status === 'offline' && (
        <span className="inline-flex items-center gap-1.5 px-2 font-medium text-bad" title="InfraDesk läuft nicht. Sobald es wieder läuft, wird automatisch gespeichert.">
          <CloudOff size={16} />
          Nicht gespeichert
        </span>
      )}
    </span>
  );
}
