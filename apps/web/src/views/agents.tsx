import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Plus, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { api, stateQuery } from '../api';
import { useStore } from '../model/store';
import { useSync } from '../model/sync';
import { CopyBlock } from '../panels/ai';
import { Problem } from '../panels/tenants';
import { Button, Dialog, Field, Segmented } from '../ui/kit';

/** Das Programm im Netz des Kunden */
export interface Agent {
  id: string;
  name: string;
  computer: string | null;
  version: string | null;
  networks: string[];
  seenAt: string | null;
  online: boolean;
}

const when = new Intl.DateTimeFormat('de-AT', { dateStyle: 'medium', timeStyle: 'short' });

export const useIsServer = () => !!useQuery({ ...stateQuery, refetchOnWindowFocus: false }).data?.server;

/** Auf dem eigenen Computer braucht es kein Programm beim Kunden, dort ist die Liste immer leer. */
export function useAgents(): Agent[] {
  const tenantId = useSync((s) => s.tenantId);
  const server = useIsServer();
  return useQuery({ queryKey: ['agents', tenantId], enabled: server && !!tenantId, refetchInterval: 5000, queryFn: () => api<Agent[]>('GET', `/tenants/${tenantId}/agents`) }).data ?? [];
}

export function AgentSelect({ label, agents, value, onChange, own }: { label: string; agents: Agent[]; value: string; onChange: (id: string) => void; own?: string }) {
  return (
    <Field label={label}>
      <select required className="field" value={value} onChange={(e) => onChange(e.target.value)}>
        {own !== undefined ? (
          <option value="">{own}</option>
        ) : (
          <option value="" disabled>
            Bitte wählen
          </option>
        )}
        {agents.map((a) => (
          <option key={a.id} value={a.id} disabled={!a.online}>
            {a.name}
            {!a.online && ' (nicht verbunden)'}
          </option>
        ))}
      </select>
    </Field>
  );
}

type System = 'docker' | 'linux' | 'windows';

function Setup({ token }: { token: string }) {
  const [system, setSystem] = useState<System>('docker');
  const url = location.origin;
  const get = `${url}/api/agent/program`;
  const text: Record<System, { command: string; hint: ReactNode }> = {
    docker: {
      command: `docker run -d --name infradesk-programm --restart unless-stopped --network host -e INFRADESK_URL=${url} -e INFRADESK_KEY=${token} node:24-alpine sh -c 'wget -qO /tmp/p.mjs "$INFRADESK_URL/api/agent/program" && exec node /tmp/p.mjs'`,
      hint: 'Für einen Linux-Rechner mit Docker, zum Beispiel eine kleine VM auf dem Proxmox. Startet nach einem Neustart von selbst wieder.',
    },
    linux: {
      command: `curl -fo infradesk-programm.mjs ${get}\nINFRADESK_URL=${url} INFRADESK_KEY=${token} node infradesk-programm.mjs`,
      hint: 'Braucht Node.js ab 22. Läuft, solange das Fenster offen ist.',
    },
    windows: {
      command: `Invoke-WebRequest ${get} -OutFile infradesk-programm.mjs\n$env:INFRADESK_URL='${url}'; $env:INFRADESK_KEY='${token}'; node infradesk-programm.mjs`,
      hint: 'In PowerShell. Braucht Node.js ab 22. Läuft, solange das Fenster offen ist.',
    },
  };
  return (
    <div className="space-y-3">
      <Segmented
        label="Worauf läuft es?"
        value={system}
        onChange={setSystem}
        options={[
          { id: 'docker', label: 'Docker' },
          { id: 'linux', label: 'Linux' },
          { id: 'windows', label: 'Windows' },
        ]}
      />
      <p className="text-sm text-soft">{text[system].hint}</p>
      <CopyBlock label="Befehl" text={text[system].command} />
      <p className="text-sm font-medium">Der Schlüssel steht im Befehl und wird nur jetzt gezeigt.</p>
      <p className="text-sm text-soft">Das Programm meldet sich von selbst hier. Beim Kunden muss dafür kein Port offen sein. Es sucht und liest nur, wenn InfraDesk es darum bittet, und ändert dort nichts.</p>
    </div>
  );
}

function SetupDialog({ agent, onClose }: { agent?: Agent; onClose: () => void }) {
  const tenantId = useSync((s) => s.tenantId);
  const client = useQueryClient();
  const agents = useAgents();
  const [name, setName] = useState('');
  const create = useMutation({
    mutationFn: () => (agent ? api<{ id: string; token: string }>('POST', `/tenants/${tenantId}/agents/${agent.id}/key`) : api<{ id: string; token: string }>('POST', `/tenants/${tenantId}/agents`, { name })),
    onSuccess: () => client.invalidateQueries({ queryKey: ['agents', tenantId] }),
  });
  const online = agents.find((a) => a.id === create.data?.id)?.online;
  return (
    <Dialog title={agent ? `Neuer Schlüssel für ${agent.name}` : 'Programm beim Kunden'} onClose={onClose} wide>
      {create.data ? (
        <>
          <Setup token={create.data.token} />
          <div className="mt-4 flex items-center justify-between gap-3">
            <span role="status" className={`text-sm font-medium ${online ? 'text-[#0f7a42] dark:text-[#4fd18b]' : 'text-soft'}`}>
              {online ? 'Verbunden.' : 'Wartet auf die erste Verbindung …'}
            </span>
            <Button variant={online ? 'solid' : 'plain'} onClick={onClose}>
              Fertig
            </Button>
          </div>
        </>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          {agent ? (
            <p className="text-sm">Der bisherige Schlüssel gilt danach nicht mehr. Das Programm läuft erst wieder, wenn du es mit dem neuen Schlüssel startest.</p>
          ) : (
            <>
              <p className="text-sm text-soft">Ein kleines Programm auf einem Rechner, der beim Kunden immer läuft. Darüber erreicht InfraDesk das Netz des Kunden, für den Scan und die Anbindungen. Bei mehreren Standorten ohne Tunnel dazwischen eines je Standort.</p>
              <Field label="Name">
                <input required maxLength={200} className="field" placeholder="Büro Linz" value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
            </>
          )}
          <Problem error={create.error} />
          <div className="flex justify-end">
            <Button type="submit" variant="solid" disabled={create.isPending}>
              {agent ? 'Schlüssel erneuern' : 'Anlegen'}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

function AgentRow({ agent: a, onRenew }: { agent: Agent; onRenew: () => void }) {
  const tenantId = useSync((s) => s.tenantId);
  const admin = useStore((s) => s.admin);
  const client = useQueryClient();
  const [sure, setSure] = useState(false);
  const remove = useMutation({ mutationFn: () => api('DELETE', `/tenants/${tenantId}/agents/${a.id}`), onSettled: () => client.invalidateQueries({ queryKey: ['agents', tenantId] }) });
  return (
    <li className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-line py-3 text-sm">
      <div className="min-w-60 flex-1">
        <div className="font-medium">{a.name}</div>
        <div className="text-soft">{[a.computer, a.networks.join(', '), a.version && `Version ${a.version}`].filter(Boolean).join(', ')}</div>
        <Problem error={remove.error} />
      </div>
      <span className={a.online ? 'text-[#0f7a42] dark:text-[#4fd18b]' : 'text-bad'}>{a.online ? 'verbunden' : a.seenAt ? `zuletzt ${when.format(new Date(a.seenAt))}` : 'noch nie verbunden'}</span>
      {admin && (
        <div className="flex gap-1">
          <Button variant="ghost" icon={<KeyRound size={16} />} aria-label={`Neuer Schlüssel für ${a.name}`} onClick={onRenew}>
            Neuer Schlüssel
          </Button>
          <Button variant={sure ? 'danger' : 'ghost'} icon={<Trash2 size={16} />} aria-label={sure ? undefined : `${a.name} entfernen`} disabled={remove.isPending} onBlur={() => setSure(false)} onClick={() => (sure ? remove.mutate() : setSure(true))}>
            {sure ? 'Wirklich entfernen?' : 'Entfernen'}
          </Button>
        </div>
      )}
    </li>
  );
}

/** Nur auf einem Server. Lokal steht InfraDesk ja selbst im Netz. */
export function AgentsSection() {
  const server = useIsServer();
  const admin = useStore((s) => s.admin);
  const agents = useAgents();
  const [dialog, setDialog] = useState<Agent | 'new'>();
  if (!server || (!admin && !agents.length)) return null;
  return (
    <section aria-label="Programm beim Kunden" className="mb-6 rounded-2xl bg-sunk p-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-60 flex-1">
          <h2 className="text-lg font-semibold">Programm beim Kunden</h2>
          {!agents.length && <p className="text-sm text-soft">Damit erreicht InfraDesk auch Geräte und Netze, die nur beim Kunden erreichbar sind. Den Netzwerkscan gibt es nur damit.</p>}
        </div>
        {admin && (
          <Button icon={<Plus size={16} />} onClick={() => setDialog('new')}>
            Programm anlegen
          </Button>
        )}
      </header>
      {agents.length > 0 && (
        <ul className="mt-3">
          {agents.map((a) => (
            <AgentRow key={a.id} agent={a} onRenew={() => setDialog(a)} />
          ))}
        </ul>
      )}
      {dialog && <SetupDialog agent={dialog === 'new' ? undefined : dialog} onClose={() => setDialog(undefined)} />}
    </section>
  );
}
