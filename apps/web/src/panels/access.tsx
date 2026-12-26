import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Plus } from 'lucide-react';
import { encode } from 'uqr';
import { useState, type FormEvent, type ReactNode } from 'react';
import { api, stateQuery, useSession, type AppState, type Role } from '../api';
import { useStore } from '../model/store';
import { flush, restart } from '../model/sync';
import { Button, Dialog, Field } from '../ui/kit';
import { CopyBlock } from './ai';
import { SsoAgain, SsoProviders, SsoSettings, SsoSignIn } from './sso';
import { Problem, saveName } from './tenants';

const submit = (fn: () => void) => (e: FormEvent) => (e.preventDefault(), fn());

/** Seite ohne Plan dahinter: Anmelden, Einladung */
function Gate({ title, text, onSubmit, children }: { title: string; text?: ReactNode; onSubmit: () => void; children: ReactNode }) {
  return (
    <main className="grid min-h-full place-items-center p-6">
      <form className="w-full max-w-sm space-y-4 rounded-2xl bg-panel p-7" onSubmit={submit(onSubmit)}>
        <div>
          <h1 className="text-2xl font-bold [font-stretch:88%]">{title}</h1>
          {text && <p className="mt-1 text-soft">{text}</p>}
        </div>
        {children}
      </form>
    </main>
  );
}

const RULE = 'Mindestens 12 Zeichen. Am besten ein paar Wörter hintereinander.';

/** Neues Passwort, zweimal eingegeben */
function NewPassword({ value, onChange }: { value: [string, string]; onChange: (v: [string, string]) => void }) {
  const differs = value[1] !== '' && value[0] !== value[1];
  return (
    <>
      <Field label="Neues Passwort">
        <input type="password" required minLength={12} maxLength={200} autoComplete="new-password" aria-describedby="password-rule" className="field" value={value[0]} onChange={(e) => onChange([e.target.value, value[1]])} />
      </Field>
      <p id="password-rule" className="-mt-2 text-sm text-soft">
        {RULE}
      </p>
      <Field label="Noch einmal">
        <input type="password" required maxLength={200} autoComplete="new-password" className="field" value={value[1]} onChange={(e) => onChange([value[0], e.target.value])} />
      </Field>
      {differs && <p className="text-sm text-bad">Die beiden Passwörter sind nicht gleich.</p>}
    </>
  );
}
const fits = ([a, b]: [string, string]) => a.length >= 12 && a === b;

/** Schickt Anmeldename und Passwort, bei Bedarf danach den Code aus der App. */
function useSignIn(login: string, onDone: () => void) {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [asked, setAsked] = useState(false);
  const enter = useMutation({
    mutationFn: () => api<{ code?: true }>('POST', '/auth/login', { login, password, ...(asked && { code }) }),
    onSuccess: (r) => (r.code ? setAsked(true) : onDone()),
    onError: () => (asked ? setCode('') : setPassword('')),
  });
  const back = () => {
    setAsked(false);
    setPassword('');
    setCode('');
    enter.reset();
  };
  return { password, setPassword, code, setCode, asked, enter, back };
}

function CodeField({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <Field label={label}>
      <input autoFocus required maxLength={40} autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} className="field tabular-nums" value={value} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}
const CODE_LABEL = 'Code aus der App oder ein Ersatzcode';

/** Nach der Anmeldung über SSO, wenn der Anbieter keinen zweiten Faktor prüft */
export function SsoCodeScreen() {
  const client = useQueryClient();
  const [code, setCode] = useState('');
  const reload = () => void client.invalidateQueries(stateQuery);
  const enter = useMutation({ mutationFn: () => api('POST', '/auth/sso/code', { code }), onSuccess: reload, onError: () => setCode('') });
  const back = useMutation({ mutationFn: () => api('POST', '/auth/logout'), onSuccess: reload });
  return (
    <Gate title="Noch ein Code" text="Öffne die Authenticator-App auf deinem Handy." onSubmit={() => enter.mutate()}>
      <CodeField label={CODE_LABEL} value={code} onChange={setCode} />
      <Problem error={enter.error ?? back.error} />
      <Button type="submit" variant="solid" className="w-full" disabled={enter.isPending}>
        Anmelden
      </Button>
      <Button variant="ghost" className="w-full" onClick={() => back.mutate()}>
        Zurück
      </Button>
    </Gate>
  );
}

export function LoginScreen({ providers, message }: { providers: AppState['sso']; message?: string }) {
  const client = useQueryClient();
  const [login, setLogin] = useState('');
  const { password, setPassword, code, setCode, asked, enter, back } = useSignIn(login, () => void client.invalidateQueries(stateQuery));
  if (asked)
    return (
      <Gate title="Noch ein Code" text="Öffne die Authenticator-App auf deinem Handy." onSubmit={() => enter.mutate()}>
        <CodeField label={CODE_LABEL} value={code} onChange={setCode} />
        <Problem error={enter.error} />
        <Button type="submit" variant="solid" className="w-full" disabled={enter.isPending}>
          Anmelden
        </Button>
        <Button variant="ghost" className="w-full" onClick={back}>
          Zurück
        </Button>
      </Gate>
    );
  return (
    <Gate title="Anmelden" onSubmit={() => enter.mutate()}>
      {message && !enter.error && (
        <p role="alert" className="text-sm text-bad">
          {message}
        </p>
      )}
      <Field label="Anmeldename">
        <input autoFocus required autoComplete="username" autoCapitalize="none" spellCheck={false} className="field" value={login} onChange={(e) => setLogin(e.target.value)} />
      </Field>
      <Field label="Passwort">
        <input type="password" required autoComplete="current-password" className="field" value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <Problem error={enter.error} />
      <Button type="submit" variant="solid" className="w-full" disabled={enter.isPending}>
        Anmelden
      </Button>
      <SsoSignIn providers={providers} />
      <p className="text-sm text-soft">Passwort vergessen oder Handy verloren? Ein Administrator kann dir helfen.</p>
    </Gate>
  );
}

/** Die Anmeldung ist abgelaufen, während der Plan offen war. */
export function ExpiredDialog() {
  const { login, hasPassword } = useSession();
  const done = () => {
    useSession.setState({ expired: false });
    void flush();
  };
  const { password, setPassword, code, setCode, asked, enter } = useSignIn(login, done);
  return (
    <Dialog title="Bitte wieder anmelden" onClose={() => {}}>
      <form className="space-y-4" onSubmit={submit(() => enter.mutate())}>
        <p className="text-soft">Deine Anmeldung ist abgelaufen. Der Plan bleibt offen, deine letzten Änderungen werden danach gespeichert.</p>
        <input type="hidden" autoComplete="username" value={login} />
        {asked ? (
          <CodeField label={CODE_LABEL} value={code} onChange={setCode} />
        ) : hasPassword ? (
          <Field label={`Passwort für ${login}`}>
            <input autoFocus type="password" required autoComplete="current-password" className="field" value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
        ) : null}
        <Problem error={enter.error} />
        {!asked && <SsoAgain onDone={done} />}
        <div className="flex justify-between gap-2">
          <Button variant="ghost" onClick={restart}>
            Andere Person
          </Button>
          {hasPassword && (
            <Button type="submit" variant="solid" disabled={enter.isPending}>
              Anmelden
            </Button>
          )}
        </div>
      </form>
    </Dialog>
  );
}

/* ---------- Zweiter Faktor ---------- */

function QrCode({ text }: { text: string }) {
  const { data, size } = encode(text, { border: 2 });
  const path = data.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ''))).join('');
  return (
    <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label="QR-Code für die Authenticator-App" className="mx-auto size-48 rounded-lg bg-white" shapeRendering="crispEdges">
      <path d={path} fill="#000" />
    </svg>
  );
}

/** App verbinden, Code prüfen, Ersatzcodes zeigen */
function SecondFactorSteps({ start, onDone }: { start: { secret: string; uri: string }; onDone: () => void }) {
  const [code, setCode] = useState('');
  const finish = useMutation({ mutationFn: () => api<{ codes: string[] }>('POST', '/auth/second/finish', { code }), onError: () => setCode('') });
  if (finish.data)
    return (
      <div className="space-y-4">
        <p>Eingerichtet. Bewahre diese Ersatzcodes sicher auf, am besten im Passwortmanager. Jeder gilt einmal, falls das Handy verloren geht. Sie werden nur jetzt angezeigt.</p>
        <CopyBlock label="Ersatzcodes" text={finish.data.codes.join('\n')} />
        <Button variant="solid" className="w-full" onClick={onDone}>
          Ich habe sie gespeichert
        </Button>
      </div>
    );
  return (
    <form className="space-y-4" onSubmit={submit(() => finish.mutate())}>
      <p className="text-soft">Scanne den Code mit einer Authenticator-App, zum Beispiel Google Authenticator, Microsoft Authenticator oder Bitwarden.</p>
      <QrCode text={start.uri} />
      <p className="text-center text-sm text-soft">
        Oder von Hand eintragen:
        <span className="mt-1 block font-mono break-all text-ink select-all">{start.secret.match(/.{4}/g)!.join(' ')}</span>
      </p>
      <CodeField label="Der sechsstellige Code aus der App" value={code} onChange={setCode} />
      <Problem error={finish.error} />
      <Button type="submit" variant="solid" className="w-full" disabled={finish.isPending || !code.trim()}>
        Bestätigen
      </Button>
    </form>
  );
}

/** Auf einem Server Pflicht, bevor es zu den Kunden geht */
export function SecondFactorScreen() {
  const client = useQueryClient();
  const start = useQuery({ queryKey: ['second'], queryFn: () => api<{ secret: string; uri: string }>('POST', '/auth/second/start', {}), staleTime: Infinity, gcTime: 0, refetchOnWindowFocus: false });
  return (
    <main className="grid min-h-full place-items-center p-6">
      <div className="w-full max-w-sm space-y-4 rounded-2xl bg-panel p-7">
        <h1 className="text-2xl font-bold [font-stretch:88%]">Zweiten Faktor einrichten</h1>
        <Problem error={start.error} />
        {start.data && <SecondFactorSteps start={start.data} onDone={() => void client.invalidateQueries(stateQuery)} />}
        <Button variant="ghost" className="w-full" onClick={logout}>
          Abmelden
        </Button>
      </div>
    </main>
  );
}

function SecondFactorSettings({ active, required, hasPassword }: { active: boolean; required: boolean; hasPassword: boolean }) {
  const client = useQueryClient();
  const [password, setPassword] = useState('');
  const reload = () => {
    setPassword('');
    start.reset();
    void client.invalidateQueries(stateQuery);
  };
  const start = useMutation({ mutationFn: () => api<{ secret: string; uri: string }>('POST', '/auth/second/start', active ? { password } : {}) });
  const remove = useMutation({
    mutationFn: () => api('POST', '/auth/second/remove', { password }),
    onSuccess: () => {
      reload();
      useStore.getState().say('Der zweite Faktor ist entfernt.');
    },
  });
  return (
    <section className="mt-6 space-y-4 border-t border-line pt-5" aria-label="Zweiter Faktor">
      <h3 className="font-semibold">Zweiter Faktor</h3>
      {start.data ? (
        <SecondFactorSteps start={start.data} onDone={reload} />
      ) : (
        <>
          <p className="text-soft">{active ? 'Eingerichtet. Beim Anmelden wird zusätzlich ein Code aus deiner App verlangt.' : 'Beim Anmelden wird zusätzlich ein Code aus einer App auf deinem Handy verlangt. Ein gestohlenes Passwort reicht dann nicht mehr.'}</p>
          {active && !hasPassword && <p className="text-sm text-soft">Neues Handy? Ein Administrator kann den zweiten Faktor entfernen, danach richtest du ihn neu ein.</p>}
          {active && hasPassword && (
            <Field label="Zum Ändern dein Passwort">
              <input type="password" autoComplete="current-password" className="field" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
          )}
          <Problem error={start.error ?? remove.error} />
          <div className={`flex justify-end gap-2 ${active && !hasPassword ? 'hidden' : ''}`}>
            {active && !required && (
              <Button variant="danger" disabled={!password || remove.isPending} onClick={() => remove.mutate()}>
                Entfernen
              </Button>
            )}
            <Button disabled={(active && !password) || start.isPending} onClick={() => start.mutate()}>
              {active ? 'Neu einrichten' : 'Einrichten'}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}

const INVITE = '#einladung=';
export const inviteToken = () => (location.hash.startsWith(INVITE) ? location.hash.slice(INVITE.length) : undefined);

export function InviteScreen({ token, providers }: { token: string; providers: AppState['sso'] }) {
  const who = useQuery({ queryKey: ['invite', token], queryFn: () => api<{ name: string; login: string; sso: boolean }>('POST', '/auth/invite', { token }), retry: false, refetchOnWindowFocus: false });
  const [password, setPassword] = useState<[string, string]>(['', '']);
  const leave = () => {
    history.replaceState(null, '', '/');
    location.reload();
  };
  const accept = useMutation({ mutationFn: () => api('POST', '/auth/accept', { token, password: password[0] }), onSuccess: leave });
  if (who.isPending) return null;
  if (!who.data)
    return (
      <Gate title="Link ungültig" text={who.error?.message} onSubmit={leave}>
        <Button type="submit">Zur Anmeldung</Button>
      </Gate>
    );
  return (
    <Gate title={`Hallo ${who.data.name}`} text={<>Wähle dein Passwort{who.data.sso && providers.length > 0 && ' oder melde dich mit deinem Firmenkonto an'}. Dein Anmeldename ist <b className="text-ink">{who.data.login}</b>.</>} onSubmit={() => accept.mutate()}>
      <input type="hidden" autoComplete="username" value={who.data.login} />
      <NewPassword value={password} onChange={setPassword} />
      <Problem error={accept.error} />
      <Button type="submit" variant="solid" className="w-full" disabled={accept.isPending || !fits(password)}>
        Loslegen
      </Button>
      {who.data.sso && <SsoSignIn providers={providers} invite={token} />}
    </Gate>
  );
}

/** Angemeldet, aber noch keinem Kunden zugeordnet */
export function NoTenants({ name }: { name: string }) {
  return (
    <Gate title="Noch kein Kunde" text={`${name}, dir ist noch kein Kunde zugeordnet. Bitte einen Administrator darum.`} onSubmit={() => location.reload()}>
      <div className="flex gap-2">
        <Button type="submit" variant="solid">
          Erneut versuchen
        </Button>
        <Button onClick={logout}>Abmelden</Button>
      </div>
    </Gate>
  );
}

export async function logout() {
  if (!(await flush())) return useStore.getState().say('Die letzten Änderungen sind noch nicht gespeichert.');
  await api('POST', '/auth/logout').then(restart, (e: Error) => useStore.getState().say(e.message));
}

export function EnableLoginDialog({ onClose }: { onClose: () => void }) {
  const client = useQueryClient();
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState<[string, string]>(['', '']);
  const enable = useMutation({
    mutationFn: () => api('POST', '/auth/enable', { login, password: password[0] }),
    onSuccess: async () => {
      await client.invalidateQueries(stateQuery);
      useStore.getState().say('Die Anmeldung ist eingerichtet.');
      onClose();
    },
  });
  return (
    <Dialog title="Anmeldung einrichten" onClose={onClose}>
      <form className="space-y-4" onSubmit={submit(() => enable.mutate())}>
        <p className="text-soft">Danach kommt niemand mehr ohne Passwort in InfraDesk, und du kannst weitere Benutzer anlegen. Du wirst Administrator. Ausschalten lässt sich die Anmeldung nicht mehr.</p>
        <Field label="Dein Anmeldename">
          <input autoFocus required minLength={2} maxLength={100} pattern="\S+" title="Ohne Leerzeichen" autoComplete="username" autoCapitalize="none" spellCheck={false} className="field" value={login} onChange={(e) => setLogin(e.target.value)} />
        </Field>
        <NewPassword value={password} onChange={setPassword} />
        <Problem error={enable.error} />
        <div className="flex justify-end">
          <Button type="submit" variant="solid" disabled={enable.isPending || !login.trim() || !fits(password)}>
            Einrichten
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function PasswordForm() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState<[string, string]>(['', '']);
  const save = useMutation({
    mutationFn: () => api('POST', '/auth/password', { current, next: next[0] }),
    onSuccess: () => {
      setCurrent('');
      setNext(['', '']);
      useStore.getState().say('Passwort geändert. Andere Geräte sind abgemeldet.');
    },
  });
  return (
    <form className="mt-6 space-y-4 border-t border-line pt-5" onSubmit={submit(() => save.mutate())}>
      <h3 className="font-semibold">Passwort ändern</h3>
      <Field label="Bisheriges Passwort">
        <input type="password" required autoComplete="current-password" className="field" value={current} onChange={(e) => setCurrent(e.target.value)} />
      </Field>
      <NewPassword value={next} onChange={setNext} />
      <Problem error={save.error} />
      <div className="flex justify-end">
        <Button type="submit" disabled={save.isPending || !current || !fits(next)}>
          Passwort ändern
        </Button>
      </div>
    </form>
  );
}

export function AccountDialog({ onClose }: { onClose: () => void }) {
  const client = useQueryClient();
  const { data } = useQuery({ ...stateQuery, refetchOnWindowFocus: false });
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
    <Dialog title={data?.login ? 'Dein Konto' : 'Dein Name'} onClose={onClose}>
      <form className="space-y-4" onSubmit={submit(() => save.mutate())}>
        <Field label="Name. Er steht ab jetzt im Protokoll, ältere Einträge behalten den alten.">
          <input required maxLength={200} className="field" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Problem error={save.error} />
        <div className="flex justify-end">
          <Button type="submit" variant="solid" disabled={save.isPending || !name.trim()}>
            Speichern
          </Button>
        </div>
      </form>
      {data?.login && <SsoSettings hasPassword={!!data.user?.hasPassword} />}
      {data?.login && <SecondFactorSettings active={!!data.user?.second} required={data.secondRequired} hasPassword={!!data.user?.hasPassword} />}
      {data?.login && data.user?.hasPassword && <PasswordForm />}
    </Dialog>
  );
}

/* ---------- Benutzer und Rechte ---------- */

interface AccountInput {
  name: string;
  login: string;
  admin: boolean;
  disabled: boolean;
  roles: Record<string, Role>;
}
interface Account extends AccountInput {
  id: string;
  ready: boolean;
  hasPassword: boolean;
  sso: string[];
  second: boolean;
}
const EMPTY: AccountInput = { name: '', login: '', admin: false, disabled: false, roles: {} };
const when = new Intl.DateTimeFormat('de-AT', { dateStyle: 'short', timeStyle: 'short' });

interface Link {
  name: string;
  token: string;
  /** Der Link gilt auch für ein SSO-Konto */
  sso: boolean;
}
function LinkBox({ name, token, sso }: Link) {
  return (
    <div className="space-y-2 rounded-xl border border-line p-4">
      <p>
        Gib <b>{name}</b> diesen Link. Damit lässt sich einmal ein Passwort wählen{sso && ' oder ein SSO-Konto verbinden'}, sieben Tage lang. Er wird nur jetzt angezeigt.
      </p>
      <CopyBlock label="Link" text={`${location.origin}/${INVITE}${token}`} />
      {['localhost', '127.0.0.1'].includes(location.hostname) && <p className="text-sm text-soft">InfraDesk läuft nur auf diesem Computer, deshalb funktioniert auch der Link nur hier.</p>}
    </div>
  );
}

function AccountForm({ account, onDone }: { account?: Account; onDone: (link?: Link) => void }) {
  const client = useQueryClient();
  const { data } = useQuery({ ...stateQuery, refetchOnWindowFocus: false });
  const [v, setV] = useState<AccountInput>(account ? { name: account.name, login: account.login, admin: account.admin, disabled: account.disabled, roles: account.roles } : EMPTY);
  const sso = !!data?.sso.length;
  const patch = (p: Partial<AccountInput>) => setV({ ...v, ...p });
  const reload = () => Promise.all([client.invalidateQueries({ queryKey: ['users'] }), client.invalidateQueries(stateQuery)]);
  const save = useMutation({
    mutationFn: () => (account ? api<{ token?: string }>('PUT', `/users/${account.id}`, v) : api<{ token?: string }>('POST', '/users', v)),
    onSuccess: async (r) => {
      await reload();
      onDone(r.token ? { name: v.name, token: r.token, sso } : undefined);
    },
  });
  const invite = useMutation({ mutationFn: () => api<{ token: string }>('POST', `/users/${account!.id}/invite`), onSuccess: (r) => onDone({ name: account!.name, token: r.token, sso: sso && !account!.hasPassword && !account!.second }) });
  const reset = useMutation({
    mutationFn: () => api('POST', `/users/${account!.id}/second/reset`),
    onSuccess: async () => {
      await reload();
      useStore.getState().say(`Der zweite Faktor von ${account!.name} ist entfernt.`);
      onDone();
    },
  });
  const setRole = (id: string, role: string) => {
    const { [id]: _, ...rest } = v.roles;
    patch({ roles: role ? { ...rest, [id]: role as Role } : rest });
  };
  return (
    <form className="space-y-4" onSubmit={submit(() => save.mutate())}>
      <Button variant="ghost" className="-ml-3" icon={<ArrowLeft size={16} />} onClick={() => onDone()}>
        Alle Benutzer
      </Button>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name">
          <input autoFocus required maxLength={200} className="field" value={v.name} onChange={(e) => patch({ name: e.target.value })} />
        </Field>
        <Field label="Anmeldename, z. B. die E-Mail-Adresse">
          <input required minLength={2} maxLength={100} pattern="\S+" title="Ohne Leerzeichen" autoComplete="off" autoCapitalize="none" spellCheck={false} className="field" value={v.login} onChange={(e) => patch({ login: e.target.value })} />
        </Field>
      </div>
      <label className="flex items-start gap-2.5">
        <input type="checkbox" className="mt-1 size-4 accent-ink" checked={v.admin} onChange={(e) => patch({ admin: e.target.checked })} />
        <span>
          Administrator
          <span className="block text-sm text-soft">Darf alle Kunden bearbeiten und verwaltet Kunden, Benutzer, KI-Zugriff und Netzwerkscans.</span>
        </span>
      </label>
      {!v.admin && (
        <fieldset>
          <legend className="mb-1 text-[13px] text-soft">Welche Kunden?</legend>
          <ul className="max-h-64 divide-y divide-line overflow-y-auto">
            {data?.tenants.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-3 py-1.5">
                <span className="min-w-0 truncate">{t.name}</span>
                <select aria-label={`Recht für ${t.name}`} className="field w-36 shrink-0" value={v.roles[t.id] ?? ''} onChange={(e) => setRole(t.id, e.target.value)}>
                  <option value="">kein Zugriff</option>
                  <option value="view">ansehen</option>
                  <option value="edit">bearbeiten</option>
                </select>
              </li>
            ))}
          </ul>
        </fieldset>
      )}
      {account && (
        <label className="flex items-start gap-2.5">
          <input type="checkbox" className="mt-1 size-4 accent-ink" checked={v.disabled} onChange={(e) => patch({ disabled: e.target.checked })} />
          <span>
            Gesperrt
            <span className="block text-sm text-soft">Wird sofort abgemeldet, KI-Schlüssel werden gelöscht. Einträge im Protokoll bleiben.</span>
          </span>
        </label>
      )}
      <Problem error={save.error ?? invite.error ?? reset.error} />
      <div className="flex flex-wrap justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          {account && !account.disabled && (
            <Button disabled={invite.isPending} onClick={() => invite.mutate()}>
              {account.hasPassword ? 'Link für neues Passwort' : 'Neuer Einladungslink'}
            </Button>
          )}
          {account?.second && (
            <Button disabled={reset.isPending} title="Etwa bei verlorenem Handy" onClick={() => reset.mutate()}>
              Zweiten Faktor entfernen
            </Button>
          )}
        </div>
        <Button type="submit" variant="solid" disabled={save.isPending || !v.name.trim() || !v.login.trim()}>
          {account ? 'Speichern' : 'Anlegen'}
        </Button>
      </div>
    </form>
  );
}

function AccessLog() {
  const { data } = useQuery({ queryKey: ['access-log'], queryFn: () => api<{ id: string; at: string; actor: string; text: string }[]>('GET', '/access-log'), gcTime: 0 });
  return (
    <ul className="max-h-96 divide-y divide-line overflow-y-auto text-sm">
      {data?.map((e) => (
        <li key={e.id} className="grid gap-x-4 py-2 sm:grid-cols-[130px_1fr]">
          <span className="text-soft tabular-nums">{when.format(new Date(e.at))}</span>
          <span>
            <b className="font-medium">{e.actor}:</b> {e.text}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function UsersDialog({ onClose }: { onClose: () => void }) {
  const [edit, setEdit] = useState<Account | 'new'>();
  const [link, setLink] = useState<Link>();
  const [sso, setSso] = useState(false);
  const [log, setLog] = useState(false);
  const { data, error } = useQuery({ queryKey: ['users'], queryFn: () => api<Account[]>('GET', '/users') });
  const tenants = useQuery({ ...stateQuery, refetchOnWindowFocus: false }).data?.tenants ?? [];
  const rights = (a: Account) => {
    if (a.disabled) return 'Gesperrt';
    if (a.admin) return 'Administrator';
    return tenants.filter((t) => a.roles[t.id]).map((t) => (a.roles[t.id] === 'edit' ? t.name : `${t.name} (nur ansehen)`)).join(', ') || 'Kein Kunde';
  };
  return (
    <Dialog title={sso ? 'Anmeldung über SSO' : edit === 'new' ? 'Neuer Benutzer' : edit ? edit.name : 'Benutzer und Rechte'} onClose={onClose} wide>
      {sso ? (
        <SsoProviders onBack={() => setSso(false)} />
      ) : edit ? (
        <AccountForm
          account={edit === 'new' ? undefined : edit}
          onDone={(l) => {
            setEdit(undefined);
            setLink(l);
          }}
        />
      ) : (
        <div className="space-y-4">
          {link && <LinkBox {...link} />}
          <Problem error={error} />
          <ul className="divide-y divide-line">
            {data?.map((a) => (
              <li key={a.id}>
                <button type="button" onClick={() => (setLink(undefined), setEdit(a))} className={`flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left hover:bg-sunk ${a.disabled ? 'text-soft' : ''}`}>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{a.name}</span>
                    <span className="block truncate text-sm text-soft">{[a.login, ...a.sso].join(', ')}</span>
                  </span>
                  <span className="max-w-[55%] text-right text-sm">
                    {rights(a)}
                    {!a.ready && !a.disabled && <span className="block text-soft">noch kein Passwort</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              <Button variant="ghost" aria-expanded={log} onClick={() => setLog(!log)}>
                {log ? 'Zugriffsprotokoll ausblenden' : 'Zugriffsprotokoll'}
              </Button>
              <Button variant="ghost" onClick={() => (setLink(undefined), setSso(true))}>
                Anmeldung über SSO
              </Button>
            </div>
            <Button variant="solid" icon={<Plus size={16} />} onClick={() => (setLink(undefined), setEdit('new'))}>
              Neuer Benutzer
            </Button>
          </div>
          {log && <AccessLog />}
        </div>
      )}
    </Dialog>
  );
}
