import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, stateQuery, useSession, type AppState } from '../api';
import { useStore } from '../model/store';
import { Button, Field } from '../ui/kit';
import { CopyBlock } from './ai';
import { Problem } from './tenants';

/* ---------- Rückkehr vom Anbieter ---------- */

/** Womit der Dienst nach der Anmeldung zurückleitet. Den Text bestimmt nur diese Liste, nicht der Link. */
const MESSAGES: Record<string, string> = {
  abgebrochen: 'Die Anmeldung wurde abgebrochen.',
  abgelaufen: 'Das hat zu lange gedauert. Bitte melde dich noch einmal an.',
  andere: 'Das ist ein anderes Konto als das, mit dem du gearbeitet hast.',
  fehler: 'Die Anmeldung über SSO hat nicht geklappt. Den Grund sieht ein Administrator im Zugriffsprotokoll.',
  gesperrt: 'Dieses Konto ist in InfraDesk gesperrt.',
  link: 'Dieser Einladungslink gilt nicht oder nicht für SSO. Bitte lass dir einen neuen geben.',
  unbekannt: 'Dieses Konto ist noch mit keinem Benutzer verbunden. Öffne deinen Einladungslink oder verbinde es unter „Dein Konto“.',
  vergeben: 'Dieses Konto gehört schon zu einem anderen Benutzer.',
};
const RESULT = '#sso=';
const START = '#sso-start=';

/** Einmal beim Laden der Seite lesen und aus der Adresse nehmen */
const hash = location.hash;
const result = hash.startsWith(RESULT) ? hash.slice(RESULT.length) : undefined;
if (result) history.replaceState(null, '', '/');
export const ssoMessage = result ? MESSAGES[result] : undefined;
/** Dieses Fenster diente nur dem erneuten Anmelden neben einem offenen Plan. */
export const ssoDone = result === 'fertig';
export const ssoStart = hash.startsWith(START) ? hash.slice(START.length).split('.') : undefined;
if (result === 'verbunden') useStore.getState().say('Dein Konto ist verbunden. Du kannst dich jetzt damit anmelden.');

const leave = (path: string, body: object) => api<{ url: string }>('POST', path, body).then(({ url }) => location.assign(url));

type Offered = AppState['sso'];

/** Ein Knopf je Anbieter */
export function SsoButtons({ providers, onPick, disabled }: { providers: Offered; onPick: (id: string) => void; disabled?: boolean }) {
  return providers.map((p) => (
    <Button key={p.id} className="w-full" disabled={disabled} onClick={() => onPick(p.id)}>
      Mit {p.name} anmelden
    </Button>
  ));
}

export function SsoSignIn({ providers, invite }: { providers: Offered; invite?: string }) {
  const start = useMutation({ mutationFn: (provider: string) => leave('/auth/sso/start', { provider, invite }) });
  if (!providers.length) return null;
  return (
    <div className="space-y-3">
      <p className="flex items-center gap-3 text-sm text-soft before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">oder</p>
      <SsoButtons providers={providers} disabled={start.isPending || start.isSuccess} onPick={(id) => start.mutate(id)} />
      <Problem error={start.error} />
    </div>
  );
}

function Note({ title, text, error }: { title: string; text?: string; error?: Error | null }) {
  return (
    <main className="grid min-h-full place-items-center p-6">
      <div className="w-full max-w-sm space-y-4 rounded-2xl bg-panel p-7">
        <h1 className="text-2xl font-bold [font-stretch:88%]">{title}</h1>
        {text && <p className="text-soft">{text}</p>}
        <Problem error={error ?? null} />
        <Button onClick={() => window.close()}>Fenster schließen</Button>
      </div>
    </main>
  );
}

/** Eigenes Fenster, das gleich zum Anbieter weitergeht */
export function SsoStartScreen({ start: [provider, only] }: { start: string[] }) {
  const [error, setError] = useState<Error>();
  useEffect(() => {
    leave('/auth/sso/start', { provider, only }).catch(setError);
  }, [provider, only]);
  return <Note title="Anmelden" text={error ? undefined : 'Einen Moment, es geht gleich weiter.'} error={error} />;
}

export function SsoDoneScreen() {
  useEffect(() => window.close(), []);
  return <Note title="Angemeldet" text="Du kannst dieses Fenster schließen und im anderen weiterarbeiten." />;
}

/** Neu anmelden, ohne den offenen Plan zu verlassen: in einem zweiten Fenster, während dieses hier wartet. */
export function SsoAgain({ onDone }: { onDone: () => void }) {
  const { userId } = useSession();
  const client = useQueryClient();
  const providers = client.getQueryData<AppState>(stateQuery.queryKey)?.sso ?? [];
  const [waiting, setWaiting] = useState(false);
  const { data } = useQuery({ queryKey: ['sso-again'], queryFn: () => api<AppState>('GET', '/state'), enabled: waiting, refetchInterval: 1500, refetchIntervalInBackground: true, gcTime: 0 });
  const back = !!data?.user && data.user.id === userId;
  useEffect(() => {
    if (back) onDone();
  }, [back]);
  return (
    <div className="space-y-2">
      <SsoButtons
        providers={providers}
        onPick={(id) => {
          window.open(`/${START}${id}.${userId}`, 'infradesk-sso', 'width=520,height=700');
          setWaiting(true);
        }}
      />
      {waiting && <p className="text-sm text-soft">Melde dich im neuen Fenster an, danach geht es hier weiter.</p>}
    </div>
  );
}

/* ---------- Dein Konto ---------- */

interface Mine {
  id: string;
  name: string;
  label: string | null;
}

export function SsoSettings({ hasPassword }: { hasPassword: boolean }) {
  const client = useQueryClient();
  const { data } = useQuery({ queryKey: ['sso-mine'], queryFn: () => api<Mine[]>('GET', '/auth/sso/mine') });
  const [open, setOpen] = useState<string>();
  const [password, setPassword] = useState('');
  const change = useMutation({
    mutationFn: async (p: Mine) => {
      if (!p.label) return leave('/auth/sso/connect', { provider: p.id, password });
      await api('POST', `/auth/sso/mine/${p.id}/disconnect`, { password });
      useStore.getState().say(`Dein Konto ist nicht mehr mit ${p.name} verbunden.`);
      setOpen(undefined);
      setPassword('');
      await client.invalidateQueries({ queryKey: ['sso-mine'] });
    },
    onError: () => setPassword(''),
  });
  if (!data?.length) return null;
  return (
    <section className="mt-6 space-y-3 border-t border-line pt-5" aria-label="Anmeldung über SSO">
      <h3 className="font-semibold">Anmeldung über SSO</h3>
      {data.map((p) => (
        <form
          key={p.id}
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            change.mutate(p);
          }}
        >
          <div className="flex items-center justify-between gap-3">
            <span className="min-w-0">
              <span className="block">{p.name}</span>
              <span className="block truncate text-sm text-soft">{p.label ? `Verbunden als ${p.label}` : 'Nicht verbunden'}</span>
            </span>
            {hasPassword && open !== p.id && (
              <Button
                aria-label={`${p.name} ${p.label ? 'trennen' : 'verbinden'}`}
                onClick={() => {
                  change.reset();
                  setPassword('');
                  setOpen(p.id);
                }}
              >
                {p.label ? 'Trennen' : 'Verbinden'}
              </Button>
            )}
          </div>
          {open === p.id && (
            <>
              <Field label="Zur Sicherheit dein Passwort in InfraDesk">
                <input autoFocus type="password" required autoComplete="current-password" className="field" value={password} onChange={(e) => setPassword(e.target.value)} />
              </Field>
              <Problem error={change.error} />
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={() => setOpen(undefined)}>
                  Abbrechen
                </Button>
                <Button type="submit" variant="solid" disabled={!password || change.isPending}>
                  {p.label ? 'Trennen' : `Weiter zu ${p.name}`}
                </Button>
              </div>
            </>
          )}
        </form>
      ))}
      {!hasPassword && <p className="text-sm text-soft">Du hast in InfraDesk kein eigenes Passwort. Zum Wechseln kann dir ein Administrator einen neuen Link geben.</p>}
    </section>
  );
}

/* ---------- Anbieter einrichten ---------- */

interface Provider {
  id: string;
  name: string;
  issuer: string;
  clientId: string;
  mfa: boolean;
  users: number;
}
const MICROSOFT = /^https:\/\/login\.microsoftonline\.com\/([^/]+)\/v2\.0$/;
const KINDS = {
  microsoft: { label: 'Microsoft 365', name: 'Microsoft 365' },
  other: { label: 'Keycloak oder anderer', name: 'Keycloak' },
};
type Kind = keyof typeof KINDS;

function MfaField({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-start gap-2.5">
      <input type="checkbox" className="mt-1 size-4 accent-ink" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        Der Anbieter prüft den zweiten Faktor
        <span className="block text-sm text-soft">InfraDesk fragt dann nicht noch einmal. Nur ankreuzen, wenn dort für alle ein zweiter Faktor Pflicht ist.</span>
      </span>
    </label>
  );
}

function NewProvider({ redirect, onDone }: { redirect: string; onDone: () => void }) {
  const [kind, setKind] = useState<Kind>('microsoft');
  const [v, setV] = useState({ name: KINDS.microsoft.name, address: '', clientId: '', secret: '', mfa: false });
  const patch = (p: Partial<typeof v>) => setV({ ...v, ...p });
  const microsoft = kind === 'microsoft';
  const save = useMutation({
    mutationFn: () => {
      const { address, ...rest } = v;
      return api('POST', '/sso/providers', { ...rest, issuer: microsoft ? `https://login.microsoftonline.com/${address.trim()}/v2.0` : address });
    },
    onSuccess: onDone,
  });
  const plain = redirect.startsWith('http:') && !redirect.startsWith('http://localhost');
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <Field label="Anbieter">
        <select
          autoFocus
          className="field"
          value={kind}
          onChange={(e) => {
            const next = e.target.value as Kind;
            setKind(next);
            patch({ address: '', ...(v.name === KINDS[kind].name && { name: KINDS[next].name }) });
          }}
        >
          {Object.entries(KINDS).map(([id, k]) => (
            <option key={id} value={id}>
              {k.label}
            </option>
          ))}
        </select>
      </Field>
      <div className="space-y-2 rounded-xl border border-line p-4 text-sm">
        {microsoft ? (
          <p>
            Im <b>Microsoft Entra Admin Center</b> unter „App-Registrierungen“ eine neue App anlegen, nur für Konten in eurem Verzeichnis. Als Umleitungs-URI die Plattform „Web“ und diese Adresse wählen. Danach unter „Zertifikate &amp; Geheimnisse“ einen geheimen Clientschlüssel anlegen.
          </p>
        ) : (
          <p>
            Beim Anbieter einen Client für <b>OpenID Connect</b> anlegen, mit Client-Geheimnis („Client authentication“ in Keycloak) und dieser Adresse als gültiger Umleitung („Valid redirect URIs“).
          </p>
        )}
        <CopyBlock label="Adresse" text={redirect} />
        {microsoft && plain && <p className="text-warn">Microsoft nimmt nur Adressen mit https:// an. Das geht also erst, wenn InfraDesk über HTTPS läuft.</p>}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name auf dem Knopf">
          <input required maxLength={200} className="field" value={v.name} onChange={(e) => patch({ name: e.target.value })} />
        </Field>
        {microsoft ? (
          <Field label="Verzeichnis-ID (Mandant)">
            <input required pattern="\s*[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}\s*" title="Zum Beispiel 1a2b3c4d-1234-1234-1234-1a2b3c4d5e6f" autoComplete="off" spellCheck={false} className="field" value={v.address} onChange={(e) => patch({ address: e.target.value })} />
          </Field>
        ) : (
          <Field label="Adresse des Anbieters (Issuer)">
            <input required maxLength={500} placeholder="https://anmeldung.example.at/realms/firma" autoComplete="off" autoCapitalize="none" spellCheck={false} className="field" value={v.address} onChange={(e) => patch({ address: e.target.value })} />
          </Field>
        )}
        <Field label={microsoft ? 'Anwendungs-ID (Client)' : 'Client-ID'}>
          <input required maxLength={300} autoComplete="off" autoCapitalize="none" spellCheck={false} className="field" value={v.clientId} onChange={(e) => patch({ clientId: e.target.value })} />
        </Field>
        <Field label={microsoft ? 'Geheimer Clientschlüssel (Wert, nicht ID)' : 'Client-Geheimnis'}>
          <input required type="password" maxLength={1000} autoComplete="off" className="field" value={v.secret} onChange={(e) => patch({ secret: e.target.value })} />
        </Field>
      </div>
      <MfaField checked={v.mfa} onChange={(mfa) => patch({ mfa })} />
      <Problem error={save.error} />
      <div className="flex justify-end">
        <Button type="submit" variant="solid" disabled={save.isPending}>
          {save.isPending ? 'Wird geprüft' : 'Anlegen'}
        </Button>
      </div>
    </form>
  );
}

function EditProvider({ provider: p, redirect, onDone }: { provider: Provider; redirect: string; onDone: () => void }) {
  const [v, setV] = useState({ name: p.name, mfa: p.mfa, secret: '' });
  const [sure, setSure] = useState(false);
  const save = useMutation({ mutationFn: () => api('PUT', `/sso/providers/${p.id}`, { ...v, secret: v.secret || undefined }), onSuccess: onDone });
  const remove = useMutation({ mutationFn: () => api('DELETE', `/sso/providers/${p.id}`), onSuccess: onDone });
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm break-all">
        <dt className="text-soft">Anbieter</dt>
        <dd>{p.issuer}</dd>
        <dt className="text-soft">Client-ID</dt>
        <dd>{p.clientId}</dd>
        <dt className="text-soft">Umleitung</dt>
        <dd>{redirect}</dd>
      </dl>
      <Field label="Name auf dem Knopf">
        <input required maxLength={200} className="field" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
      </Field>
      <Field label="Neues Client-Geheimnis. Leer lassen, um das alte zu behalten.">
        <input type="password" maxLength={1000} autoComplete="off" className="field" value={v.secret} onChange={(e) => setV({ ...v, secret: e.target.value })} />
      </Field>
      <MfaField checked={v.mfa} onChange={(mfa) => setV({ ...v, mfa })} />
      {sure && (
        <p className="text-sm text-bad">
          {p.users ? `${p.users === 1 ? 'Ein Benutzer ist' : `${p.users} Benutzer sind`} damit verbunden und wird abgemeldet. Wer kein Passwort hat, braucht danach einen neuen Link.` : 'Damit ist noch niemand verbunden.'}
        </p>
      )}
      <Problem error={save.error ?? remove.error} />
      <div className="flex justify-between gap-2">
        <Button variant="danger" disabled={remove.isPending} onBlur={() => setSure(false)} onClick={() => (sure ? remove.mutate() : setSure(true))}>
          {sure ? 'Wirklich entfernen?' : 'Entfernen'}
        </Button>
        <Button type="submit" variant="solid" disabled={save.isPending || !v.name.trim()}>
          Speichern
        </Button>
      </div>
    </form>
  );
}

export function SsoProviders({ onBack }: { onBack: () => void }) {
  const client = useQueryClient();
  const { data, error } = useQuery({ queryKey: ['sso-providers'], queryFn: () => api<{ ready: boolean; redirect: string; providers: Provider[] }>('GET', '/sso/providers') });
  const [edit, setEdit] = useState<Provider | 'new'>();
  const done = () => {
    setEdit(undefined);
    for (const queryKey of [['sso-providers'], ['users'], stateQuery.queryKey]) void client.invalidateQueries({ queryKey });
  };
  return (
    <div className="space-y-4">
      <Button variant="ghost" className="-ml-3" icon={<ArrowLeft size={16} />} onClick={() => (edit ? setEdit(undefined) : onBack())}>
        {edit ? 'Alle Anbieter' : 'Alle Benutzer'}
      </Button>
      <Problem error={error} />
      {data && edit === 'new' && <NewProvider redirect={data.redirect} onDone={done} />}
      {data && edit && edit !== 'new' && <EditProvider provider={edit} redirect={data.redirect} onDone={done} />}
      {data && !edit && (
        <>
          <p className="text-soft">Benutzer melden sich mit ihrem Firmenkonto an, zum Beispiel aus Microsoft 365. Wer hinein darf und welche Kunden er sieht, bestimmst weiter du unter „Benutzer und Rechte“. Die Anmeldung mit Passwort bleibt möglich.</p>
          <ul className="divide-y divide-line">
            {data.providers.map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => setEdit(p)} className="flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left hover:bg-sunk">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{p.name}</span>
                    <span className="block truncate text-sm text-soft">{MICROSOFT.test(p.issuer) ? `Verzeichnis ${MICROSOFT.exec(p.issuer)![1]}` : p.issuer}</span>
                  </span>
                  <span className="text-right text-sm">
                    {p.users === 1 ? '1 Benutzer' : `${p.users} Benutzer`}
                    {p.mfa && <span className="block text-soft">prüft zweiten Faktor</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {data.ready ? (
            <div className="flex justify-end">
              <Button variant="solid" icon={<Plus size={16} />} onClick={() => setEdit('new')}>
                Neuer Anbieter
              </Button>
            </div>
          ) : (
            <p className="text-sm text-soft">Dafür muss auf dem Server zuerst INFRADESK_SECRET gesetzt sein, siehe Anleitung.</p>
          )}
        </>
      )}
    </div>
  );
}
