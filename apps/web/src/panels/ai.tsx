import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Eye, Sparkles } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { api, stateQuery, type AiAccess, type Proposal, type Tenant } from '../api';
import { useStore } from '../model/store';
import { decide, preview, useSync } from '../model/sync';
import { Button, Dialog, IconButton, MARK, Segmented } from '../ui/kit';

/** Ohne HTTPS gibt es im Browser nur den alten Weg in die Zwischenablage. */
async function copy(text: string) {
  if (navigator.clipboard) return navigator.clipboard.writeText(text);
  const area = document.createElement('textarea');
  area.value = text;
  // In einem offenen Dialog lässt sich nur auswählen, was darin liegt
  (document.querySelector('dialog[open]') ?? document.body).append(area);
  area.select();
  const done = document.execCommand('copy');
  area.remove();
  if (!done) throw new Error('Kopieren ging nicht.');
}

const ACCESS: Record<AiAccess, string> = {
  off: 'Die KI sieht diesen Kunden nicht.',
  propose: 'Die KI darf den Plan lesen und Änderungen vorschlagen. In den Plan kommt nur, was du freigibst.',
  log: 'Die KI darf lesen und vorschlagen. Erledigte Wartungen trägt sie auf deine Ansage direkt ein.',
};

export function CopyBlock({ label, text }: { label: string; text: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex items-start gap-1 rounded-lg bg-sunk py-1 pr-1 pl-3">
      <pre className="min-w-0 flex-1 py-1.5 text-[13px] break-all whitespace-pre-wrap">{text}</pre>
      <IconButton
        label={done ? 'Kopiert' : `${label} kopieren`}
        onClick={() => void copy(text).then(() => (setDone(true), setTimeout(() => setDone(false), 2000)))}
      >
        {done ? <Check size={16} /> : <Copy size={16} />}
      </IconButton>
    </div>
  );
}

/** Legt je Kunde fest, was die KI darf, und erklärt das Verbinden. */
export function AiDialog({ onClose }: { onClose: () => void }) {
  const client = useQueryClient();
  const tenantId = useSync((s) => s.tenantId);
  const company = useStore((s) => s.doc.company);
  const state = useQuery({ ...stateQuery, refetchOnWindowFocus: false });
  const admin = useStore((s) => s.admin);
  const login = !!state.data?.login;
  const [key, setKey] = useState<string>();
  const setup = useQuery({ queryKey: ['ai-setup'], queryFn: () => api<{ script: string | null }>('GET', '/ai-setup'), staleTime: Infinity });
  const access = state.data?.tenants.find((t) => t.id === tenantId)?.ai ?? 'off';
  const save = useMutation({
    mutationFn: (ai: AiAccess) => api<Tenant>('PUT', `/tenants/${tenantId}/ai`, { ai }),
    onSettled: () => client.invalidateQueries(stateQuery),
  });
  const value = save.isPending ? save.variables : access;
  return (
    <Dialog title="KI-Zugriff" onClose={onClose} wide>
      <div className="space-y-5">
        <div>
          <Segmented
            label={`Zugriff auf ${company}`}
            value={value}
            onChange={(v) => (admin ? save.mutate(v) : useStore.getState().say('Das legt ein Administrator fest.'))}
            options={[
              { id: 'off', label: 'Aus' },
              { id: 'propose', label: 'Vorschlagen' },
              { id: 'log', label: 'Vorschlagen und Wartung eintragen' },
            ]}
          />
          <p className="mt-2">{ACCESS[value]}</p>
          <p className="mt-1 text-sm text-soft">
            Gilt nur für {company}. Liest die KI den Plan, gehen diese Daten an ihren Anbieter. Kläre das bei Kundendaten vorher.
          </p>
          {save.error && (
            <p role="alert" className="mt-1 text-sm text-bad">
              {save.error.message}
            </p>
          )}
        </div>
        {value !== 'off' && setup.data && (
          <div className="space-y-4 border-t border-line pt-4">
            <h3 className="font-semibold">Einmal verbinden</h3>
            {login && <AiKeys created={key} onCreate={setKey} />}
            {(!login || key) && (
              <>
                <div className="space-y-1.5">
                  <p className="text-sm">
                    <b>Claude Desktop:</b> Einstellungen, Entwickler, „Config bearbeiten“. Diesen Block eintragen, bei bereits vorhandenen „mcpServers“ nur den Teil „infradesk“. Danach Claude Desktop neu starten.
                  </p>
                  {!setup.data.script && (
                    <p className="text-sm">
                      Vorher{' '}
                      <a className="font-medium underline underline-offset-4" href="/api/mcp-stdio.mjs" download>
                        dieses Verbindungsprogramm
                      </a>{' '}
                      speichern und seinen Pfad unten einsetzen. Es braucht Node.js.
                    </p>
                  )}
                  <CopyBlock label="Block" text={JSON.stringify({ mcpServers: { infradesk: { command: 'node', args: [setup.data.script ?? 'C:\\Pfad\\zu\\mcp-stdio.mjs', `${location.origin}/mcp`], ...(key && { env: { INFRADESK_KEY: key } }) } } }, null, 2)} />
                </div>
                <div className="space-y-1.5">
                  <p className="text-sm">
                    <b>Claude Code:</b> einmal in einem Terminal ausführen.
                  </p>
                  <CopyBlock label="Befehl" text={`claude mcp add --scope user --transport http infradesk ${location.origin}/mcp${key ? ` --header "Authorization: Bearer ${key}"` : ''}`} />
                </div>
              </>
            )}
            <p className="text-sm text-soft">{setup.data.script && 'InfraDesk muss laufen, während die KI damit arbeitet. '}Zum Ausprobieren: „Welche Wartungen sind bei {company} überfällig?“</p>
          </div>
        )}
      </div>
    </Dialog>
  );
}

interface AiKey {
  id: string;
  name: string;
  createdAt: string;
  usedAt: string | null;
}
const day = new Intl.DateTimeFormat('de-AT', { dateStyle: 'medium' });

/** Mit Anmeldung weist sich jedes KI-Programm mit einem eigenen Schlüssel aus. */
function AiKeys({ created, onCreate }: { created?: string; onCreate: (key?: string) => void }) {
  const client = useQueryClient();
  const [name, setName] = useState('');
  const { data } = useQuery({ queryKey: ['ai-keys'], queryFn: () => api<AiKey[]>('GET', '/ai-keys') });
  const reload = () => client.invalidateQueries({ queryKey: ['ai-keys'] });
  const add = useMutation({ mutationFn: () => api<{ token: string }>('POST', '/ai-keys', { name }), onSuccess: (r) => (onCreate(r.token), setName('')), onSettled: reload });
  const remove = useMutation({ mutationFn: (id: string) => api('DELETE', `/ai-keys/${id}`), onSuccess: () => onCreate(undefined), onSettled: reload });
  const error = add.error ?? remove.error;
  return (
    <div className="space-y-2 text-sm">
      <p>Jedes KI-Programm bekommt einen eigenen Schlüssel. Damit darf es höchstens so viel wie du.</p>
      <ul className="divide-y divide-line">
        {data?.map((k) => (
          <li key={k.id} className="flex items-center gap-2 py-1">
            <span className="min-w-0 flex-1 truncate">
              <b>{k.name}</b> <span className="text-soft">{k.usedAt ? `zuletzt ${day.format(new Date(k.usedAt))}` : 'noch nicht benutzt'}</span>
            </span>
            <Button variant="danger" aria-label={`Schlüssel ${k.name} löschen`} disabled={remove.isPending} onClick={() => remove.mutate(k.id)}>
              Löschen
            </Button>
          </li>
        ))}
      </ul>
      <form className="flex gap-2" onSubmit={(e) => (e.preventDefault(), add.mutate())}>
        <input required maxLength={200} aria-label="Name des Schlüssels" placeholder="z. B. Claude auf meinem PC" className="field" value={name} onChange={(e) => setName(e.target.value)} />
        <Button type="submit" variant="solid" disabled={add.isPending || !name.trim()}>
          Anlegen
        </Button>
      </form>
      {error && (
        <p role="alert" className="text-bad">
          {error.message}
        </p>
      )}
      {created && <p className="font-medium">Der neue Schlüssel steht unten schon im Text. Er wird nur jetzt angezeigt.</p>}
    </div>
  );
}

const useProposals = () => {
  const tenantId = useSync((s) => s.tenantId);
  const key = useSync((s) => s.proposals);
  return useQuery({
    queryKey: ['proposals', tenantId, key],
    queryFn: () => api<Proposal[]>('GET', `/tenants/${tenantId}/proposals`),
    enabled: !!key,
    staleTime: Infinity,
  }).data;
};

function Decision({ proposal, onDone, children }: { proposal: Proposal; onDone?: () => void; children?: ReactNode }) {
  const run = useMutation({
    mutationFn: (accept: boolean) => decide(proposal, accept),
    onSuccess: (_, accept) => {
      useStore.getState().say(accept ? 'Vorschlag übernommen.' : 'Vorschlag abgelehnt.');
      onDone?.();
    },
    onError: (e) => useStore.getState().say(e.message),
  });
  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="solid" disabled={run.isPending} onClick={() => run.mutate(true)}>
        Übernehmen
      </Button>
      {children}
      <Button variant="danger" disabled={run.isPending} onClick={() => run.mutate(false)}>
        Ablehnen
      </Button>
    </div>
  );
}

const STEPS = 8;

function ProposalCard({ proposal, onClose }: { proposal: Proposal; onClose: () => void }) {
  const [all, setAll] = useState(false);
  const steps = all ? proposal.steps : proposal.steps.slice(0, STEPS);
  return (
    <li className="space-y-3 border-t border-line py-4 first:border-0 first:pt-1">
      <div>
        <h3 className="font-semibold">{proposal.title}</h3>
        {proposal.reason && <p className="mt-1 whitespace-pre-line text-soft">{proposal.reason}</p>}
      </div>
      <ul className="list-disc space-y-0.5 pl-5 text-sm">
        {steps.map((s, i) => (
          <li key={i}>{s}</li>
        ))}
      </ul>
      {proposal.steps.length > steps.length && (
        <Button variant="ghost" onClick={() => setAll(true)}>
          Alle {proposal.steps.length} Schritte zeigen
        </Button>
      )}
      <Decision proposal={proposal} onDone={onClose}>
        <Button
          icon={<Eye size={16} />}
          onClick={async () => {
            onClose();
            if (!(await preview(proposal))) useStore.getState().say('Der Plan wurde inzwischen geändert, der Vorschlag passt nicht mehr dazu.');
          }}
        >
          Im Plan ansehen
        </Button>
      </Decision>
    </li>
  );
}

export function ProposalsButton() {
  const readOnly = useStore((s) => s.readOnly);
  const count = useSync((s) => (s.proposals ? s.proposals.split(',').length : 0));
  const [open, setOpen] = useState(false);
  const list = useProposals();
  const close = () => setOpen(false);
  return (
    <>
      {count > 0 && !readOnly && (
        <button type="button" onClick={() => setOpen(true)} className="inline-flex min-h-9 shrink-0 items-center gap-2 rounded-lg bg-[#16a35a]/15 px-3 text-sm font-medium hover:bg-[#16a35a]/25">
          <Sparkles size={16} />
          <span className="max-[1199px]:sr-only">{count === 1 ? 'Vorschlag' : 'Vorschläge'}</span>
          {count}
        </button>
      )}
      {open && count > 0 && list && (
        <Dialog title="Vorschläge der KI" onClose={close} wide>
          <ul>
            {list.map((p) => (
              <ProposalCard key={p.id} proposal={p} onClose={close} />
            ))}
          </ul>
        </Dialog>
      )}
    </>
  );
}

const LEGEND = { new: 'neu', changed: 'geändert', gone: 'entfernt' } as const;

/** Leiste, solange ein Vorschlag im Plan gezeigt wird */
export function PreviewBar() {
  const shown = useStore((s) => s.preview);
  const proposal = useProposals()?.find((p) => p.id === shown?.id);
  if (!shown || !proposal) return null;
  return (
    <div role="region" aria-label="Vorschau" className="float rise flex max-w-3xl flex-wrap items-center justify-center gap-x-5 gap-y-2 py-2 pr-2 pl-4 text-sm">
      <div>
        <div className="font-semibold">Vorschau: {proposal.title}</div>
        <div className="flex gap-3 text-[13px] text-soft">
          {(['new', 'changed', 'gone'] as const).map((k) => (
            <span key={k} className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm" style={{ background: MARK[k] }} />
              {LEGEND[k]}
            </span>
          ))}
        </div>
      </div>
      <Decision proposal={proposal}>
        <Button onClick={() => useStore.getState().endPreview()}>Schließen</Button>
      </Decision>
    </div>
  );
}
