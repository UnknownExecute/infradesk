import { ConflictException, HttpException, Inject, Injectable, NotFoundException, UnauthorizedException, UnprocessableEntityException } from '@nestjs/common';
import { Config } from './config';
import { Db, type Query } from './db';
import { checkPassword, hashPassword, hashToken, newToken } from './password';
import { matchingStep, newRecoveryCodes, newSecret, plainRecoveryCode } from './totp';

/** Recht an einem Kunden. Administratoren dürfen alle Kunden bearbeiten. */
export type Role = 'view' | 'edit';
export interface User {
  id: string;
  name: string;
  login: string | null;
  admin: boolean;
  /** Hat den zweiten Faktor eingerichtet */
  second: boolean;
  /** Fehlt bei Benutzern, die sich nur über SSO anmelden */
  hasPassword: boolean;
  /** Anbieter, über den diese Sitzung angemeldet ist */
  via?: string | null;
  /** Der Anbieter hat den zweiten Faktor geprüft */
  strong?: boolean;
}
/** Wer sich beim Anbieter ausgewiesen hat */
export interface Identity {
  provider: { id: string; name: string; mfa: boolean };
  subject: string;
  label: string;
}
/** Warum eine Anmeldung über SSO nicht geklappt hat. Den Text dazu hat die Oberfläche. */
export type SsoReason = 'abgebrochen' | 'abgelaufen' | 'andere' | 'fehler' | 'gesperrt' | 'link' | 'unbekannt' | 'vergeben';
export class SsoError extends Error {
  constructor(
    readonly reason: SsoReason,
    /** Für das Zugriffsprotokoll */
    readonly detail?: string,
  ) {
    super(detail ?? reason);
  }
}
export interface Account extends User {
  disabled: boolean;
  /** Hat schon ein Passwort gewählt oder ein SSO-Konto verbunden */
  ready: boolean;
  /** Namen der verbundenen SSO-Anbieter */
  sso: string[];
  roles: Record<string, Role>;
}
export interface AccountInput {
  name: string;
  login: string;
  admin: boolean;
  disabled: boolean;
  roles: Record<string, Role>;
}

const USER = 'u.id, u.name, u.login, u.admin, u.totp is not null as second, u.password is not null as "hasPassword"';
const LOG_ENTRIES = 200;
const FREE_TRIES = 5;
const MAX_WAIT = 15 * 60_000;
/** Über SSO kürzer, damit ein beim Anbieter gesperrtes Konto noch am selben Tag draußen ist */
const ALIVE = "s.used_at > now() - interval '12 hours' and s.created_at > now() - case when s.provider_id is null then interval '14 days' else interval '12 hours' end";
const WAITING = "s.pending and s.created_at > now() - interval '10 minutes'";

/** Bremst das Durchprobieren von Passwörtern. Nach einem Neustart beginnt die Zählung neu. */
class Brake {
  private readonly tries = new Map<string, { count: number; until: number; last: number }>();

  /** Zählt schon vor der Prüfung, damit gleichzeitige Versuche nicht durchrutschen. */
  take(key: string) {
    const now = Date.now();
    if (this.tries.size > 10_000) for (const [k, t] of this.tries) if (now - t.last > MAX_WAIT) this.tries.delete(k);
    const t = this.tries.get(key) ?? { count: 0, until: 0, last: now };
    if (t.until > now) {
      const minutes = Math.ceil((t.until - now) / 60_000);
      throw new HttpException(`Zu viele Versuche. Bitte warte ${minutes === 1 ? 'eine Minute' : `${minutes} Minuten`}.`, 429);
    }
    if (now - t.last > MAX_WAIT) t.count = 0;
    t.count++;
    t.last = now;
    if (t.count >= FREE_TRIES) t.until = now + Math.min(MAX_WAIT, 60_000 * 2 ** (t.count - FREE_TRIES));
    this.tries.set(key, t);
  }
  clear(key: string) {
    this.tries.delete(key);
  }
}

@Injectable()
export class AuthService {
  private on = false;
  private readonly brake = new Brake();
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(Config) readonly config: Config,
  ) {}

  /** Auf einem Server gilt die Anmeldung immer, sonst sobald jemand ein Passwort hat. Ausschalten lässt sie sich nicht. */
  async active() {
    if (this.config.server) return true;
    this.on ||= (await this.db.system((q) => q('select 1 from users where password is not null limit 1'))).length > 0;
    return this.on;
  }

  /** Auf einem echten Server kommt niemand ohne zweiten Faktor an Daten. */
  complete(user: User) {
    return user.second || !!user.strong || !this.config.secondRequired;
  }

  /** Ohne Anmeldung arbeitet jeder an diesem Computer als erster Benutzer. */
  private async local(): Promise<User | undefined> {
    const [user] = await this.db.system((q) => q<User>(`select ${USER} from users u order by created_at limit 1`));
    return user;
  }

  async bySession(token: string | undefined, touch: boolean): Promise<User | undefined> {
    if (!(await this.active())) return this.local();
    if (!token) return undefined;
    const hash = hashToken(token);
    return this.db.system(async (q) => {
      const [row] = await q<User & { stale: boolean }>(
        `select ${USER}, s.provider_id as via, coalesce(p.mfa, false) as strong, s.used_at < now() - interval '1 minute' as stale
         from sessions s join users u on u.id = s.user_id left join sso_providers p on p.id = s.provider_id
         where s.hash = $1 and not u.disabled and not s.pending and ${ALIVE}`,
        [hash],
      );
      if (!row) return undefined;
      const { stale, ...user } = row;
      if (touch && stale) await q('update sessions set used_at = now() where hash = $1', [hash]);
      return user;
    });
  }

  async byAiKey(token: string | undefined): Promise<User | undefined> {
    if (!(await this.active())) return this.local();
    if (!token) return undefined;
    const [user] = await this.db.system((q) =>
      q<User>(`update ai_keys k set used_at = now() from users u where u.id = k.user_id and k.hash = $1 and not u.disabled
         returning ${USER}, exists (select from sso_identities i join sso_providers p on p.id = i.provider_id where i.user_id = u.id and p.mfa) as strong`, [hashToken(token)]),
    );
    return user && this.complete(user) ? user : undefined;
  }

  async role(user: User, tenantId: string): Promise<Role | undefined> {
    const [row] = await this.db.system((q) =>
      user.admin ? q<{ role: Role }>("select 'edit' as role from tenants where id = $1", [tenantId]) : q<{ role: Role }>('select role from members where tenant_id = $1 and user_id = $2', [tenantId, user.id]),
    );
    return row?.role;
  }

  async saveName(user: User | undefined, name: string): Promise<User> {
    if (!user && (await this.active())) throw new UnauthorizedException('Bitte melde dich an.');
    const [saved] = await this.db.system((q) =>
      user
        ? q<User>(`update users u set name = $2 where id = $1 returning ${USER}`, [user.id, name])
        : q<User>(`insert into users as u (name, admin) values ($1, true) returning ${USER}`, [name]),
    );
    return saved!;
  }

  /* ---------- Anmelden ---------- */

  /** Schaltet die Anmeldung ein. Ab jetzt kommt niemand mehr ohne Passwort hinein. */
  async enable(login: string, password: string) {
    if (this.config.server) throw new ConflictException('Die Anmeldung ist schon eingerichtet.');
    const user = await this.local();
    if (!user) throw new UnprocessableEntityException('Bitte zuerst deinen Namen eintragen.');
    this.checkRules(password, login);
    const hash = await hashPassword(password);
    return this.db.system(async (q) => {
      await this.lock(q);
      if ((await q('select 1 from users where password is not null')).length) throw new ConflictException('Die Anmeldung ist schon eingerichtet.');
      await q('update users set login = $2, password = $3, admin = true where id = $1', [user.id, login, hash]);
      await this.note(q, user.name, 'Anmeldung eingerichtet');
      return this.open(q, user.id);
    });
  }

  /** Liefert keinen Schlüssel, wenn noch der Code aus der App fehlt. */
  async login(login: string, password: string, code: string | undefined, from: string): Promise<string | undefined> {
    const key = `${from} ${login.toLowerCase()}`;
    this.brake.take(key);
    const [user] = await this.db.system((q) => q<User & { password: string | null; disabled: boolean }>(`select ${USER}, u.password, u.disabled from users u where lower(login) = lower($1)`, [login]));
    const right = await checkPassword(password, user?.password);
    if (!right || user!.disabled) {
      // Unbekannte Eingaben nicht festhalten, es könnte ein vertipptes Passwort sein
      await this.db.system((q) => this.note(q, user?.name ?? 'Unbekannt', 'Anmeldung fehlgeschlagen'));
      throw new UnauthorizedException('Anmeldename oder Passwort stimmt nicht.');
    }
    if (user!.second) {
      if (!code) return undefined;
      await this.confirmCode(user!, code);
    }
    this.brake.clear(key);
    return this.db.system(async (q) => {
      await this.note(q, user!.name, 'Angemeldet');
      return this.open(q, user!.id);
    });
  }

  /* ---------- Anmelden über SSO ---------- */

  /** Meldet an, wer sein Konto schon verbunden hat. `only` lässt nur diesen Benutzer zu. */
  async ssoLogin(identity: Identity, only?: string) {
    const { provider, subject, label } = identity;
    return this.db.system(async (q) => {
      const [user] = await q<User & { disabled: boolean }>(
        `select ${USER}, u.disabled from sso_identities i join users u on u.id = i.user_id where i.provider_id = $1 and i.subject = $2`,
        [provider.id, subject],
      );
      // Bewusst kein Abgleich über die E-Mail-Adresse: Sie lässt sich bei manchen Anbietern frei wählen
      if (!user) throw new SsoError('unbekannt', `${label} ist mit keinem Benutzer verbunden`);
      if (user.disabled) throw new SsoError('gesperrt', `${user.name} ist gesperrt`);
      if (only && only !== user.id) throw new SsoError('andere');
      await q('update sso_identities set label = $3 where provider_id = $1 and subject = $2', [provider.id, subject, label]);
      const pending = user.second && !provider.mfa;
      if (!pending) await this.note(q, user.name, `Angemeldet über ${provider.name}`);
      return this.open(q, user.id, provider.id, pending);
    });
  }

  /** Nimmt eine Einladung mit einem SSO-Konto statt mit einem Passwort an. */
  async ssoAccept(identity: Identity, token: string) {
    return this.db.system(async (q) => {
      const [used] = await q<{ id: string }>('delete from invites where hash = $1 and expires_at > now() returning user_id as id', [hashToken(token)]);
      const user = used && (await this.find(q, used.id));
      if (!user || user.disabled || !this.mayAcceptBySso(user)) throw new SsoError('link');
      await q('delete from sessions where user_id = $1', [user.id]);
      await this.connect(q, user, identity);
      return this.open(q, user.id, identity.provider.id);
    });
  }

  /** Hat jemand schon ein Passwort oder einen zweiten Faktor, reicht der Link allein nicht, um ein SSO-Konto zu verbinden. */
  mayAcceptBySso(user: User) {
    return !user.hasPassword && !user.second;
  }

  async ssoConnect(identity: Identity, userId: string) {
    return this.db.system(async (q) => {
      const user = await this.find(q, userId);
      if (user.disabled) throw new SsoError('gesperrt');
      await this.connect(q, user, identity);
    });
  }

  private async connect(q: Query, user: User, { provider, subject, label }: Identity) {
    await q('delete from sso_identities where provider_id = $1 and user_id = $2', [provider.id, user.id]);
    const linked = await q('insert into sso_identities (provider_id, subject, user_id, label) values ($1, $2, $3, $4) on conflict (provider_id, subject) do nothing returning 1', [provider.id, subject, user.id, label]);
    if (!linked.length) throw new SsoError('vergeben', `${label} gehört schon zu einem anderen Benutzer`);
    await this.note(q, user.name, `Mit ${provider.name} verbunden: ${label}`);
  }

  /** Geht nur mit Passwort, sonst käme der Benutzer nicht mehr hinein. */
  async ssoDisconnect(user: User, providerId: string, password: string) {
    await this.confirmPassword(user, password);
    return this.db.system(async (q) => {
      const [gone] = await q<{ name: string }>('delete from sso_identities i using sso_providers p where p.id = i.provider_id and p.id = $1 and i.user_id = $2 returning p.name', [providerId, user.id]);
      if (!gone) throw new NotFoundException('Damit ist dein Konto nicht verbunden.');
      await q('delete from sessions where provider_id = $1 and user_id = $2', [providerId, user.id]);
      await this.note(q, user.name, `Verbindung mit ${gone.name} getrennt`);
      return {};
    });
  }

  /** Beim Anbieter angemeldet, nur der Code aus der App fehlt noch */
  async waiting(token: string | undefined) {
    if (!token) return undefined;
    const [user] = await this.db.system((q) => q<User>(`select ${USER}, s.provider_id as via from sessions s join users u on u.id = s.user_id where s.hash = $1 and not u.disabled and ${WAITING}`, [hashToken(token)]));
    return user;
  }

  async finishWaiting(token: string | undefined, code: string) {
    const user = await this.waiting(token);
    if (!user) throw new UnauthorizedException('Das hat zu lange gedauert. Bitte melde dich noch einmal an.');
    await this.confirmCode(user, code);
    return this.db.system(async (q) => {
      await q('delete from sessions where hash = $1', [hashToken(token!)]);
      await this.note(q, user.name, 'Angemeldet über SSO und mit Code');
      return this.open(q, user.id, user.via);
    });
  }

  async logout(token: string | undefined) {
    if (token) await this.db.system((q) => q('delete from sessions where hash = $1', [hashToken(token)]));
  }

  async changePassword(user: User, current: string, next: string) {
    await this.confirmPassword(user, current);
    this.checkRules(next, user.login);
    const hash = await hashPassword(next);
    return this.db.system((q) => this.setPassword(q, user, hash, 'Passwort geändert'));
  }

  /** Zu wem ein Einladungslink gehört */
  async invite(token: string) {
    const [user] = await this.db.system((q) =>
      q<User>(`select ${USER} from invites i join users u on u.id = i.user_id where i.hash = $1 and i.expires_at > now() and not u.disabled`, [hashToken(token)]),
    );
    if (!user) throw new NotFoundException('Dieser Link gilt nicht mehr. Bitte lass dir einen neuen geben.');
    return user;
  }

  async acceptInvite(token: string, password: string) {
    const user = await this.invite(token);
    this.checkRules(password, user.login);
    const hash = await hashPassword(password);
    return this.db.system(async (q) => {
      const used = await q('delete from invites where hash = $1 and expires_at > now() returning user_id', [hashToken(token)]);
      if (!used.length) throw new NotFoundException('Dieser Link gilt nicht mehr. Bitte lass dir einen neuen geben.');
      const session = await this.setPassword(q, user, hash, 'Passwort über einen Link gesetzt');
      if (!user.second) return session;
      // Der Link ersetzt nur das Passwort, nicht den zweiten Faktor
      await q('delete from sessions where user_id = $1', [user.id]);
      return undefined;
    });
  }

  /* ---------- Zweiter Faktor ---------- */

  /** Beginnt das Einrichten. Es gilt erst, wenn ein Code aus der App stimmt. */
  async startSecond(user: User, password?: string) {
    await this.mustBeActive();
    if (user.second) await this.confirmPassword(user, password);
    const secret = newSecret();
    await this.db.system((q) => q('update users set totp_new = $2 where id = $1', [user.id, secret]));
    const label = encodeURIComponent(`InfraDesk:${user.login}`);
    return { secret, uri: `otpauth://totp/${label}?secret=${secret}&issuer=InfraDesk` };
  }

  async finishSecond(user: User, code: string) {
    const key = `code ${user.id}`;
    this.brake.take(key);
    return this.db.system(async (q) => {
      const [row] = await q<{ secret: string | null }>('select totp_new as secret from users where id = $1 for update', [user.id]);
      const step = row?.secret ? matchingStep(row.secret, code.replace(/\s/g, '')) : undefined;
      if (step === undefined) throw new UnprocessableEntityException('Der Code stimmt nicht. Geht die Uhr auf dem Handy richtig?');
      this.brake.clear(key);
      await q('update users set totp = totp_new, totp_new = null, totp_step = $2 where id = $1', [user.id, step]);
      await q('delete from recovery_codes where user_id = $1', [user.id]);
      const codes = newRecoveryCodes();
      for (const c of codes) await q('insert into recovery_codes (user_id, hash) values ($1, $2)', [user.id, hashToken(plainRecoveryCode(c))]);
      await q('delete from sessions where user_id = $1', [user.id]);
      await this.note(q, user.name, 'Zweiten Faktor eingerichtet');
      return { codes, session: await this.open(q, user.id, user.via) };
    });
  }

  async removeSecond(user: User, password: string) {
    if (this.config.secondRequired) throw new ConflictException('Auf dem Server ist der zweite Faktor Pflicht.');
    await this.confirmPassword(user, password);
    return this.resetSecond(user.name, user.id, false);
  }

  /** Etwa bei verlorenem Handy. Beim nächsten Anmelden lässt er sich neu einrichten. */
  async resetSecond(by: string, id: string, signOut = true) {
    return this.db.system(async (q) => {
      const user = await this.find(q, id);
      await q('update users set totp = null, totp_new = null where id = $1', [id]);
      await q('delete from recovery_codes where user_id = $1', [id]);
      if (signOut) await q('delete from sessions where user_id = $1', [id]);
      await this.note(q, by, `Zweiten Faktor von ${user.name} entfernt`);
      return {};
    });
  }

  private async confirmCode(user: User, code: string) {
    const key = `code ${user.id}`;
    this.brake.take(key);
    if (!(await this.checkCode(user, code))) {
      await this.db.system((q) => this.note(q, user.name, 'Falscher Code beim Anmelden'));
      throw new UnauthorizedException('Der Code stimmt nicht.');
    }
    this.brake.clear(key);
  }

  /** Jeder Code gilt nur einmal, auch wenn ihn jemand mitgelesen hat. */
  private checkCode(user: User, code: string) {
    return this.db.system(async (q) => {
      const [row] = await q<{ totp: string }>('select totp from users where id = $1', [user.id]);
      const step = matchingStep(row!.totp, code.replace(/\s/g, ''));
      if (step !== undefined) return (await q('update users set totp_step = $2 where id = $1 and totp_step < $2 returning id', [user.id, step])).length > 0;
      const used = await q('delete from recovery_codes where user_id = $1 and hash = $2 returning hash', [user.id, hashToken(plainRecoveryCode(code))]);
      if (used.length) await this.note(q, user.name, 'Mit einem Ersatzcode angemeldet');
      return used.length > 0;
    });
  }

  /* ---------- Benutzer verwalten ---------- */

  /** Der erste Administrator auf einem Server. Sein Passwort wählt er über den Link. */
  async createFirst(name: string, login: string) {
    if (!this.config.server || (await this.accounts()).some((a) => a.ready)) throw new ConflictException('Es gibt schon einen Administrator.');
    return this.createAccount({ name: 'Server' }, { name, login, admin: true, disabled: false, roles: {} });
  }

  accounts(): Promise<Account[]> {
    return this.db.system((q) =>
      q<Account>(
        `select ${USER}, u.disabled,
           u.password is not null or exists (select from sso_identities i where i.user_id = u.id) as ready,
           coalesce((select jsonb_agg(p.name order by p.name) from sso_identities i join sso_providers p on p.id = i.provider_id where i.user_id = u.id), '[]') as sso,
           coalesce((select jsonb_object_agg(m.tenant_id, m.role) from members m where m.user_id = u.id), '{}') as roles
         from users u order by u.disabled, lower(u.name)`,
      ),
    );
  }

  async createAccount(by: Pick<User, 'name'>, input: AccountInput) {
    await this.mustBeActive();
    return this.db.system(async (q) => {
      await this.lock(q);
      await this.mustBeFree(q, input.login);
      const [user] = await q<{ id: string }>('insert into users (name, login, admin, disabled) values ($1, $2, $3, $4) returning id', [input.name, input.login, input.admin, input.disabled]);
      await this.setRoles(q, user!.id, input.roles);
      await this.note(q, by.name, `Benutzer ${input.name} angelegt: ${await this.describe(q, input)}`);
      return { id: user!.id, token: await this.newInvite(q, user!.id) };
    });
  }

  async updateAccount(by: User, id: string, input: AccountInput) {
    await this.mustBeActive();
    return this.db.system(async (q) => {
      await this.lock(q);
      await this.find(q, id);
      await this.mustBeFree(q, input.login, id);
      await q('update users set name = $2, login = $3, admin = $4, disabled = $5 where id = $1', [id, input.name, input.login, input.admin, input.disabled]);
      if (!(await q('select 1 from users where admin and not disabled and password is not null limit 1')).length)
        throw new UnprocessableEntityException('Es muss mindestens einen Administrator geben, der sich mit Passwort anmelden kann.');
      await this.setRoles(q, id, input.roles);
      if (input.disabled) for (const table of ['sessions', 'invites', 'ai_keys']) await q(`delete from ${table} where user_id = $1`, [id]);
      await this.note(q, by.name, `Benutzer ${input.name} geändert: ${await this.describe(q, input)}`);
      return {};
    });
  }

  /** Neuer Link, etwa bei vergessenem Passwort. Das alte Passwort gilt, bis der Link benutzt wird. */
  async renewInvite(by: string, id: string) {
    await this.mustBeActive();
    return this.db.system(async (q) => {
      const user = await this.find(q, id);
      if (user.disabled) throw new UnprocessableEntityException('Dieser Benutzer ist gesperrt.');
      await this.note(q, by, `Link für ${user.name} erstellt`);
      return { token: await this.newInvite(q, id) };
    });
  }

  log() {
    return this.db.system((q) => q<{ id: string; at: string; actor: string; text: string }>(`select id, at, actor, text from access_log order by id desc limit ${LOG_ENTRIES}`));
  }
  record(user: Pick<User, 'name'>, text: string) {
    return this.db.system((q) => this.note(q, user.name, text));
  }

  /* ---------- Schlüssel für die KI ---------- */

  aiKeys(user: User) {
    return this.db.system((q) => q<{ id: string; name: string; createdAt: string; usedAt: string | null }>('select id, name, created_at as "createdAt", used_at as "usedAt" from ai_keys where user_id = $1 order by created_at', [user.id]));
  }

  async createAiKey(user: User, name: string) {
    await this.mustBeActive();
    const token = `ifd_${newToken()}`;
    await this.db.system(async (q) => {
      await q('insert into ai_keys (hash, user_id, name) values ($1, $2, $3)', [hashToken(token), user.id, name]);
      await this.note(q, user.name, `KI-Schlüssel „${name}“ angelegt`);
    });
    return { token };
  }

  removeAiKey(user: User, id: string) {
    return this.db.system(async (q) => {
      const [key] = await q<{ name: string }>('delete from ai_keys where id = $1 and user_id = $2 returning name', [id, user.id]);
      if (!key) throw new NotFoundException('Diesen Schlüssel gibt es nicht.');
      await this.note(q, user.name, `KI-Schlüssel „${key.name}“ gelöscht`);
      return {};
    });
  }

  /* ---------- Hilfen ---------- */

  async confirmPassword(user: User, password = '') {
    const key = `password ${user.id}`;
    this.brake.take(key);
    const [row] = await this.db.system((q) => q<{ password: string | null }>('select password from users where id = $1', [user.id]));
    if (!(await checkPassword(password, row?.password))) throw new UnprocessableEntityException('Das bisherige Passwort stimmt nicht.');
    this.brake.clear(key);
  }

  private checkRules(password: string, login: string | null) {
    if (password.length < 12) throw new UnprocessableEntityException('Das Passwort braucht mindestens 12 Zeichen.');
    if (new Set(password).size < 5 || (login && login.length > 3 && password.toLowerCase().includes(login.toLowerCase())))
      throw new UnprocessableEntityException('Dieses Passwort ist zu leicht zu erraten.');
  }

  async mustBeActive() {
    if (!(await this.active())) throw new ConflictException('Bitte zuerst die Anmeldung einrichten.');
  }

  private async mustBeFree(q: Query, login: string, except?: string) {
    if ((await q('select 1 from users where lower(login) = lower($1) and id is distinct from $2::uuid', [login, except ?? null])).length)
      throw new ConflictException('Diesen Anmeldenamen gibt es schon.');
  }

  private async find(q: Query, id: string) {
    const [user] = await q<User & { disabled: boolean }>(`select ${USER}, u.disabled from users u where id = $1`, [id]);
    if (!user) throw new NotFoundException('Diesen Benutzer gibt es nicht.');
    return user;
  }

  private async setRoles(q: Query, userId: string, roles: Record<string, Role>) {
    await q('delete from members where user_id = $1', [userId]);
    for (const [tenantId, role] of Object.entries(roles)) await q('insert into members (tenant_id, user_id, role) select id, $2, $3 from tenants where id = $1', [tenantId, userId, role]);
  }

  private async describe(q: Query, { admin, disabled, roles }: AccountInput) {
    if (disabled) return 'gesperrt';
    if (admin) return 'Administrator';
    const names = await q<{ id: string; name: string }>('select id, name from tenants where id = any($1::uuid[]) order by lower(name)', [Object.keys(roles)]);
    return names.map((t) => `${t.name} ${roles[t.id] === 'edit' ? 'bearbeiten' : 'ansehen'}`).join(', ') || 'kein Kunde';
  }

  private async setPassword(q: Query, user: User, hash: string, text: string) {
    await q('update users set password = $2 where id = $1', [user.id, hash]);
    await q('delete from sessions where user_id = $1', [user.id]);
    await q('delete from invites where user_id = $1', [user.id]);
    await this.note(q, user.name, text);
    return this.open(q, user.id);
  }

  private async open(q: Query, userId: string, via: string | null = null, pending = false) {
    await q(`delete from sessions s where not (${ALIVE}) or (s.pending and not (${WAITING}))`);
    const token = newToken();
    await q('insert into sessions (hash, user_id, provider_id, pending) values ($1, $2, $3, $4)', [hashToken(token), userId, via, pending]);
    return token;
  }

  private async newInvite(q: Query, userId: string) {
    const token = newToken();
    await q(
      `insert into invites (hash, user_id, expires_at) values ($1, $2, now() + interval '7 days')
       on conflict (user_id) do update set hash = excluded.hash, expires_at = excluded.expires_at`,
      [hashToken(token), userId],
    );
    return token;
  }

  private note(q: Query, actor: string, text: string) {
    return q('insert into access_log (actor, text) values ($1, $2)', [actor, text]);
  }

  /** Änderungen an Benutzern laufen nacheinander, sonst könnten sich zwei Administratoren gegenseitig aussperren. */
  private lock(q: Query) {
    return q('select pg_advisory_xact_lock(4712)');
  }
}
