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
}
export interface Account extends User {
  disabled: boolean;
  /** Hat schon ein Passwort gewählt */
  ready: boolean;
  roles: Record<string, Role>;
}
export interface AccountInput {
  name: string;
  login: string;
  admin: boolean;
  disabled: boolean;
  roles: Record<string, Role>;
}

const USER = 'u.id, u.name, u.login, u.admin, u.totp is not null as second';
const LOG_ENTRIES = 200;
const FREE_TRIES = 5;
const MAX_WAIT = 15 * 60_000;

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
    return user.second || !this.config.secondRequired;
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
        `select ${USER}, s.used_at < now() - interval '1 minute' as stale from sessions s join users u on u.id = s.user_id
         where s.hash = $1 and not u.disabled and s.used_at > now() - interval '12 hours' and s.created_at > now() - interval '14 days'`,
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
      q<User>(`update ai_keys k set used_at = now() from users u where u.id = k.user_id and k.hash = $1 and not u.disabled returning ${USER}`, [hashToken(token)]),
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
      const codes = `code ${user!.id}`;
      this.brake.take(codes);
      if (!(await this.checkCode(user!, code))) {
        await this.db.system((q) => this.note(q, user!.name, 'Falscher Code beim Anmelden'));
        throw new UnauthorizedException('Der Code stimmt nicht.');
      }
      this.brake.clear(codes);
    }
    this.brake.clear(key);
    return this.db.system(async (q) => {
      await q("delete from sessions where used_at < now() - interval '12 hours' or created_at < now() - interval '14 days'");
      await this.note(q, user!.name, 'Angemeldet');
      return this.open(q, user!.id);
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
      return { codes, session: await this.open(q, user.id) };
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
        `select ${USER}, u.disabled, u.password is not null as ready,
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
        throw new UnprocessableEntityException('Es muss mindestens einen Administrator geben, der sich anmelden kann.');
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
  record(user: User, text: string) {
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

  private async confirmPassword(user: User, password = '') {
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

  private async mustBeActive() {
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

  private async open(q: Query, userId: string) {
    const token = newToken();
    await q('insert into sessions (hash, user_id) values ($1, $2)', [hashToken(token), userId]);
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
