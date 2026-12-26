import { randomUUID } from 'node:crypto';
import { BadGatewayException, ConflictException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { isPrivateIp } from '@infradesk/model';
import * as oidc from 'openid-client';
import { AuthService, SsoError, type Identity, type SsoReason, type User } from './auth.service';
import { Db } from './db';
import { Vault } from './vault';

export interface Provider {
  id: string;
  name: string;
  issuer: string;
  clientId: string;
  /** Der Anbieter prüft den zweiten Faktor */
  mfa: boolean;
}
type Stored = Provider & { secret: string };
export interface ProviderInput {
  name: string;
  issuer: string;
  clientId: string;
  secret: string;
  mfa: boolean;
}

/** Was zwischen dem Klick auf „Anmelden“ und der Rückkehr vom Anbieter gemerkt wird, verschlüsselt im Browser */
interface Flow {
  provider: string;
  state: string;
  nonce: string;
  verifier: string;
  until: number;
  /** Einladung, die damit angenommen wird */
  invite?: string;
  /** Angemeldeter Benutzer, der das Konto mit seinem verbindet */
  connect?: string;
  /** Nur dieser Benutzer darf sich anmelden, in einem eigenen Fenster neben dem offenen Plan */
  only?: string;
}
export type Purpose = Pick<Flow, 'invite' | 'connect' | 'only'>;
export interface Outcome {
  /** Was die Oberfläche danach zeigt */
  show?: SsoReason | 'verbunden' | 'fertig';
  session?: string;
}

const FIELDS = 'id, name, issuer, client_id as "clientId", mfa';
const FLOW = 'sso-flow';
export const FLOW_MINUTES = 10;
const WAIT_SECONDS = 10;
const REREAD = 60 * 60_000;
const WELL_KNOWN = /\/\.well-known\/openid-configuration$/;
export const CALLBACK = '/api/auth/sso/callback';

@Injectable()
export class SsoService {
  /** Was die Anbieter über sich sagen (Adressen und Schlüssel) */
  private readonly known = new Map<string, { at: number; config: oidc.Configuration }>();
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(Vault) private readonly vault: Vault,
  ) {}

  /* ---------- Anbieter verwalten ---------- */

  /** Für die Anmeldeseite, also für alle sichtbar */
  async offered(): Promise<{ id: string; name: string }[]> {
    if (!this.vault.ready) return [];
    return this.db.system((q) => q<{ id: string; name: string }>('select id, name from sso_providers order by created_at'));
  }

  async list() {
    const providers = await this.db.system((q) =>
      q<Provider & { users: number }>(`select ${FIELDS}, (select count(*)::int from sso_identities where provider_id = p.id) as users from sso_providers p order by created_at`),
    );
    return { ready: this.vault.ready, providers };
  }

  async create(by: User, input: ProviderInput) {
    await this.auth.mustBeActive();
    if (!this.vault.ready) throw new ConflictException('Zuerst muss auf dem Server INFRADESK_SECRET gesetzt werden, siehe Anleitung.');
    const issuer = this.checkIssuer(input.issuer);
    const provider: Stored = { id: randomUUID(), name: input.name, issuer, clientId: input.clientId, mfa: input.mfa, secret: '' };
    provider.secret = this.vault.seal(input.secret, this.place(provider));
    // Ein Tippfehler in der Adresse fällt so gleich auf
    try {
      await this.discover(provider);
    } catch (e) {
      const named = e instanceof oidc.ClientError && e.code === 'OAUTH_JSON_ATTRIBUTE_COMPARISON_FAILED';
      throw new UnprocessableEntityException(named ? 'Der Anbieter nennt eine andere Adresse als „issuer“. Bitte genau diese eintragen, auch mit oder ohne Schrägstrich am Ende.' : 'Unter dieser Adresse antwortet kein Anbieter für OpenID Connect.');
    }
    await this.db.system((q) =>
      q('insert into sso_providers (id, name, issuer, client_id, secret, mfa) values ($1, $2, $3, $4, $5, $6)', [provider.id, provider.name, issuer, provider.clientId, provider.secret, provider.mfa]),
    );
    await this.auth.record(by, `SSO-Anbieter ${provider.name} angelegt: ${issuer}${provider.mfa ? ', prüft den zweiten Faktor' : ''}`);
    return { id: provider.id };
  }

  /** Adresse und Client-ID bleiben, denn die Kennungen der verbundenen Konten gelten nur dafür. */
  async update(by: User, id: string, input: { name: string; mfa: boolean; secret?: string }) {
    const old = await this.find(id);
    const secret = input.secret ? this.vault.seal(input.secret, this.place(old)) : old.secret;
    await this.db.system((q) => q('update sso_providers set name = $2, mfa = $3, secret = $4 where id = $1', [id, input.name, input.mfa, secret]));
    this.known.delete(id);
    await this.auth.record(by, `SSO-Anbieter ${input.name} geändert: ${input.mfa ? 'prüft den zweiten Faktor' : 'ohne eigenen zweiten Faktor'}${input.secret ? ', neues Geheimnis' : ''}`);
    return {};
  }

  /** Meldet alle ab, die darüber angemeldet sind. */
  async remove(by: User, id: string) {
    const { name } = await this.find(id);
    await this.db.system((q) => q('delete from sso_providers where id = $1', [id]));
    this.known.delete(id);
    await this.auth.record(by, `SSO-Anbieter ${name} entfernt`);
    return {};
  }

  /** Welche Anbieter der Benutzer verbunden hat */
  mine(user: User) {
    return this.db.system((q) =>
      q<{ id: string; name: string; label: string | null }>(
        'select p.id, p.name, i.label from sso_providers p left join sso_identities i on i.provider_id = p.id and i.user_id = $1 order by p.created_at',
        [user.id],
      ),
    );
  }

  /* ---------- Anmelden ---------- */

  /** Liefert die Adresse beim Anbieter und was sich der Browser bis zur Rückkehr merkt. */
  async start(id: string, origin: string, purpose: Purpose = {}) {
    await this.auth.mustBeActive();
    const provider = await this.find(id);
    const config = await this.discover(provider).catch((e: unknown) => {
      console.error(`SSO-Anbieter ${provider.name} nicht erreichbar:`, reasonOf(e));
      throw new BadGatewayException(`${provider.name} ist gerade nicht erreichbar.`);
    });
    const flow: Flow = { ...purpose, provider: id, state: oidc.randomState(), nonce: oidc.randomNonce(), verifier: oidc.randomPKCECodeVerifier(), until: Date.now() + FLOW_MINUTES * 60_000 };
    const url = oidc.buildAuthorizationUrl(config, {
      redirect_uri: origin + CALLBACK,
      scope: 'openid profile email',
      state: flow.state,
      nonce: flow.nonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(flow.verifier),
      code_challenge_method: 'S256',
    });
    if (!this.allowed(url)) throw new BadGatewayException(`${provider.name} nennt eine unsichere Adresse.`);
    return { url: url.href, flow: Buffer.from(this.vault.seal(JSON.stringify(flow), FLOW), 'base64').toString('base64url') };
  }

  /** Der Browser kommt vom Anbieter zurück. Wirft nie, der Benutzer soll eine lesbare Seite sehen. */
  async finish(url: URL, sealed: string | undefined): Promise<Outcome> {
    const flow = sealed && this.vault.ready ? this.vault.open(sealed, FLOW) : undefined;
    const { provider: id, until, ...rest } = (flow ? JSON.parse(flow) : { until: 0 }) as Flow;
    if (until < Date.now()) return { show: 'abgelaufen' };
    let name = 'SSO';
    try {
      const provider = await this.find(id);
      name = provider.name;
      const identity = await this.identify(provider, url, rest);
      if (rest.connect) {
        await this.auth.ssoConnect(identity, rest.connect);
        return { show: 'verbunden' };
      }
      if (rest.invite) return { session: await this.auth.ssoAccept(identity, rest.invite) };
      return { session: await this.auth.ssoLogin(identity, rest.only), show: rest.only ? 'fertig' : undefined };
    } catch (e) {
      if (e instanceof oidc.AuthorizationResponseError && e.error === 'access_denied') return { show: 'abgebrochen' };
      const known = e instanceof SsoError;
      const detail = known ? e.detail : reasonOf(e);
      if (!known) console.error(`Anmeldung über ${name} fehlgeschlagen:`, detail);
      if (detail) await this.auth.record({ name: 'Unbekannt' }, `Anmeldung über ${name} fehlgeschlagen: ${detail}`);
      return { show: known ? e.reason : 'fehler' };
    }
  }

  /** Tauscht den Code gegen das ID-Token und prüft Unterschrift, Aussteller, Empfänger, Ablauf, `state`, `nonce` und PKCE. */
  private async identify(provider: Stored, url: URL, { state, nonce, verifier }: Pick<Flow, 'state' | 'nonce' | 'verifier'>): Promise<Identity> {
    const tokens = await oidc.authorizationCodeGrant(await this.discover(provider), url, { expectedState: state, expectedNonce: nonce, pkceCodeVerifier: verifier, idTokenExpected: true });
    const claims = tokens.claims()!;
    const label = [claims.preferred_username, claims.email, claims.name].find((v): v is string => typeof v === 'string' && !!v.trim()) ?? claims.sub;
    return { provider, subject: claims.sub, label: label.slice(0, 200) };
  }

  /* ---------- Hilfen ---------- */

  private async find(id: string) {
    const [provider] = await this.db.system((q) => q<Stored>(`select ${FIELDS}, secret from sso_providers where id = $1`, [id]));
    if (!provider) throw new NotFoundException('Diesen SSO-Anbieter gibt es nicht.');
    return provider;
  }

  private async discover(provider: Stored) {
    const known = this.known.get(provider.id);
    if (known && Date.now() - known.at < REREAD) return known.config;
    const secret = this.vault.ready ? this.vault.open(provider.secret, this.place(provider)) : undefined;
    if (secret === undefined) throw new Error('Das Geheimnis lässt sich nicht lesen. Hat sich INFRADESK_SECRET geändert?');
    const issuer = new URL(provider.issuer);
    const config = await oidc.discovery(issuer, provider.clientId, secret, undefined, {
      timeout: WAIT_SECONDS,
      execute: [oidc.enableNonRepudiationChecks, ...(issuer.protocol === 'http:' && this.allowed(issuer) ? [oidc.allowInsecureRequests] : [])],
    });
    this.known.set(provider.id, { at: Date.now(), config });
    return config;
  }

  private checkIssuer(value: string) {
    const url = URL.canParse(value) ? new URL(value) : undefined;
    if (!url || url.username || url.search || url.hash) throw new UnprocessableEntityException('Die Adresse muss so aussehen: https://anmeldung.example.at/realms/firma');
    if (!this.allowed(url)) throw new UnprocessableEntityException('Der Anbieter muss über https:// erreichbar sein.');
    // Dort könnte sich sonst jedes Microsoft-Konto der Welt ausweisen
    if (url.hostname === 'login.microsoftonline.com' && /^\/(common|organizations|consumers)(\/|$)/i.test(url.pathname))
      throw new UnprocessableEntityException('Bitte die Verzeichnis-ID eurer Firma eintragen, nicht „common“ oder „organizations“.');
    return value.replace(WELL_KNOWN, '');
  }

  /** Ohne HTTPS nur im eigenen Netz und nur, solange InfraDesk selbst noch keines hat */
  private allowed({ protocol, hostname }: URL) {
    return protocol === 'https:' || (protocol === 'http:' && !this.auth.config.https && (hostname === 'localhost' || isPrivateIp(hostname) || hostname === '127.0.0.1'));
  }

  private place = ({ id, issuer, clientId }: Pick<Provider, 'id' | 'issuer' | 'clientId'>) => `sso ${id} ${issuer} ${clientId}`;
}

/** Kurz und ohne Geheimnisse, etwa „invalid_client: AADSTS7000222: The provided client secret keys are expired“ */
function reasonOf(e: unknown) {
  if (e instanceof oidc.ResponseBodyError) return [e.error, e.error_description?.split(/[\r\n]/)[0]].filter(Boolean).join(': ').slice(0, 200);
  if (e instanceof oidc.AuthorizationResponseError) return e.error.slice(0, 60);
  const { code, message } = e as { code?: string; message?: string };
  return (code ?? message ?? 'unbekannter Fehler').slice(0, 200);
}
