import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { generateKeyPair } from 'jose';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { AuthService } from '../src/auth.service';
import { Config } from '../src/config';
import { Db } from '../src/db';
import { codeAt, stepNow } from '../src/totp';
import { Vault } from '../src/vault';
import { openTestDb } from './database';
import { openTestProvider } from './provider';

const SECRET = 'Lange Leitung 42';
const vault = Vault.random();
const PEOPLE = { 's-1': 'anna@firma.at', 's-2': 'max@firma.at', 's-3': 'dominik', 's-4': 'eva@firma.at' };
let db: Db;
let app: INestApplication;
let origin: string;
let idp: Awaited<ReturnType<typeof openTestProvider>>;
let provider: string;

/** Ein Browser mit Cookies */
class Browser {
  jar = new Map<string, string>();
  constructor(private readonly at = () => origin) {}
  private async fetch(url: string, init: RequestInit = {}) {
    const cookie = [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await fetch(url, { ...init, redirect: 'manual', headers: { 'content-type': 'application/json', ...(cookie && { cookie }) } });
    for (const line of res.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
      if (value) this.jar.set(name!, value);
      else this.jar.delete(name!);
    }
    return res;
  }
  async call(method: string, path: string, body?: unknown) {
    const res = await this.fetch(`${this.at()}/api${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as any, cookies: res.headers.getSetCookie() };
  }
  /** Geht zum Anbieter, meldet sich dort an und liefert die Adresse für die Rückkehr. */
  async away(who: string, start: object = {}, path = '/auth/sso/start') {
    const { status, body } = await this.call('POST', path, { provider, ...start });
    expect(status, body.message).toBe(200);
    const res = await fetch(`${body.url}&who=${encodeURIComponent(who)}`, { redirect: 'manual' });
    return res.headers.get('location')!;
  }
  /** Wohin InfraDesk nach der Rückkehr leitet */
  async back(url: string) {
    const res = await this.fetch(url);
    expect(res.status).toBe(302);
    return res.headers.get('location');
  }
  sso = async (who: string, start?: object, path?: string) => this.back(await this.away(who, start, path));
  state = async () => (await this.call('GET', '/state')).body;
}
const admin = new Browser();
const input = (login: string, more = {}) => ({ name: login, login, admin: false, disabled: false, roles: {}, ...more });
const invite = async (login: string, more = {}) => (await admin.call('POST', '/users', input(login, more))).body as { id: string; token: string };
const log = async () => JSON.stringify((await admin.call('GET', '/access-log')).body);
const setMfa = (mfa: boolean) => admin.call('PUT', `/sso/providers/${provider}`, { name: 'Firma', mfa });

async function serve(config: Config) {
  const a = await createApp(db, undefined, undefined, config, vault);
  await a.listen(0, '127.0.0.1');
  return { app: a, port: (a.getHttpServer().address() as AddressInfo).port };
}

beforeAll(async () => {
  idp = await openTestProvider(PEOPLE);
  db = await openTestDb();
  const s = await serve(new Config());
  app = s.app;
  origin = `http://localhost:${s.port}`;
  await admin.call('PUT', '/me', { name: 'Dominik' });
  await admin.call('POST', '/auth/enable', { login: 'dominik', password: SECRET });
});
afterEach(() => {
  delete idp.tamper.claims;
  delete idp.tamper.key;
});
afterAll(async () => {
  await app.close();
  await db.close();
  await idp.close();
});

describe('Anbieter einrichten', () => {
  const good = () => ({ name: 'Firma', issuer: idp.issuer, clientId: idp.clientId, secret: idp.secret, mfa: false });
  it('lehnt falsche und unsichere Adressen ab', async () => {
    const issuers = ['quatsch', 'http://anmeldung.example.at/realms/x', 'https://login.microsoftonline.com/common/v2.0', 'https://login.microsoftonline.com/organizations/v2.0', `${idp.issuer}/`, idp.issuer.replace('test', 'fehlt')];
    for (const issuer of issuers) expect((await admin.call('POST', '/sso/providers', { ...good(), issuer })).status, issuer).toBe(422);
    expect((await admin.state()).sso).toEqual([]);
  });
  it('erscheint danach auf der Anmeldeseite, das Geheimnis kommt nie zurück', async () => {
    // Auch die ganze Adresse aus der Anleitung des Anbieters geht
    const { status, body } = await admin.call('POST', '/sso/providers', { ...good(), issuer: `${idp.issuer}/.well-known/openid-configuration` });
    expect(status).toBe(201);
    provider = body.id;
    expect((await new Browser().state()).sso).toEqual([{ id: provider, name: 'Firma' }]);
    const list = (await admin.call('GET', '/sso/providers')).body;
    expect(list).toEqual({ ready: true, redirect: `${origin}/api/auth/sso/callback`, providers: [{ id: provider, name: 'Firma', issuer: idp.issuer, clientId: idp.clientId, mfa: false, users: 0 }] });
    expect(JSON.stringify(await db.system((q) => q('select * from sso_providers')))).not.toContain(idp.secret);
  });
});

describe('Anmelden über SSO', () => {
  it('verbindet nie von selbst, auch nicht bei gleichem Namen', async () => {
    const b = new Browser();
    expect(await b.sso('dominik')).toBe('/#sso=unbekannt');
    expect((await b.state()).user).toBeNull();
    expect(await log()).toContain('dominik ist mit keinem Benutzer verbunden');
  });

  it('eine Einladung geht ohne Passwort, danach reicht der Knopf', async () => {
    const { token } = await invite('anna');
    const b = new Browser();
    expect((await b.call('POST', '/auth/invite', { token })).body.sso).toBe(true);
    expect(await b.sso('anna@firma.at', { invite: token })).toBe('/');
    expect((await b.state()).user).toMatchObject({ name: 'anna', hasPassword: false });
    // Der Link ist verbraucht
    expect(await new Browser().sso('eva@firma.at', { invite: token })).toBe('/#sso=link');

    const again = new Browser();
    expect(await again.sso('anna@firma.at')).toBe('/');
    expect((await again.state()).user.name).toBe('anna');
    expect((await admin.call('GET', '/users')).body.find((u: any) => u.name === 'anna')).toMatchObject({ ready: true, hasPassword: false, sso: ['Firma'] });
  });

  it('ein Konto beim Anbieter gehört nur zu einem Benutzer, die Einladung bleibt dann gültig', async () => {
    const { token } = await invite('doppelt');
    expect(await new Browser().sso('anna@firma.at', { invite: token })).toBe('/#sso=vergeben');
    expect((await new Browser().call('POST', '/auth/invite', { token })).status).toBe(200);
  });

  it('ein Link für jemanden mit Passwort verbindet kein SSO-Konto', async () => {
    const { id, token } = await invite('pass');
    await new Browser().call('POST', '/auth/accept', { token, password: SECRET });
    const link = (await admin.call('POST', `/users/${id}/invite`)).body.token;
    expect(await new Browser().sso('eva@firma.at', { invite: link })).toBe('/#sso=link');
  });

  it('wer schon ein Passwort hat, verbindet selbst und kann wieder trennen', async () => {
    expect((await admin.call('POST', '/auth/sso/connect', { provider, password: 'falsch' })).status).toBe(422);
    expect(await admin.sso('dominik', { password: SECRET }, '/auth/sso/connect')).toBe('/#sso=verbunden');
    expect((await admin.call('GET', '/auth/sso/mine')).body).toEqual([{ id: provider, name: 'Firma', label: 'dominik' }]);
    const b = new Browser();
    expect(await b.sso('dominik')).toBe('/');
    expect((await b.state()).user.admin).toBe(true);
    expect((await admin.call('POST', `/auth/sso/mine/${provider}/disconnect`, { password: SECRET })).status).toBe(200);
    expect((await b.state()).user).toBeNull();
    expect(await b.sso('dominik')).toBe('/#sso=unbekannt');
  });

  it('gesperrte Benutzer kommen nicht hinein', async () => {
    const { id, token } = await invite('max');
    const b = new Browser();
    await b.sso('max@firma.at', { invite: token });
    await admin.call('PUT', `/users/${id}`, input('max', { disabled: true }));
    expect((await b.state()).user).toBeNull();
    expect(await b.sso('max@firma.at')).toBe('/#sso=gesperrt');
  });

  it('neben einem offenen Plan darf sich nur dieselbe Person anmelden', async () => {
    const { id } = (await admin.call('GET', '/users')).body.find((u: any) => u.name === 'anna');
    const other = (await admin.state()).user.id;
    const b = new Browser();
    expect(await b.sso('anna@firma.at', { only: other })).toBe('/#sso=andere');
    expect((await b.state()).user).toBeNull();
    expect(await b.sso('anna@firma.at', { only: id })).toBe('/#sso=fertig');
  });

  it('gilt höchstens 12 Stunden, auch bei ständiger Nutzung', async () => {
    const b = new Browser();
    await b.sso('anna@firma.at');
    await db.system((q) => q("update sessions set created_at = now() - interval '13 hours'"));
    expect((await b.state()).user).toBeNull();
    expect((await admin.state()).user.name).toBe('Dominik');
  });
});

describe('Rückkehr vom Anbieter', () => {
  it('gilt nur im selben Browser, nur einmal und nicht ewig', async () => {
    const b = new Browser();
    const url = await b.away('anna@firma.at');
    expect(await new Browser().back(url)).toBe('/#sso=abgelaufen');
    expect(await b.back(url)).toBe('/');
    expect(await b.back(url)).toBe('/#sso=abgelaufen');
    // Eine Rückkehr, die zu einer anderen Anmeldung gehört
    const c = new Browser();
    await c.away('anna@firma.at');
    expect(await c.back(await new Browser().away('anna@firma.at'))).toBe('/#sso=fehler');
    expect((await c.state()).user).toBeNull();
  });
  it('Abbrechen beim Anbieter', async () => {
    expect(await new Browser().sso('-')).toBe('/#sso=abgebrochen');
  });
  it('das Cookie für den Weg ist verschlüsselt und für Skripte nicht lesbar', async () => {
    const { cookies } = await new Browser().call('POST', '/auth/sso/start', { provider });
    expect(cookies[0]).toMatch(/^infradesk-sso=[\w-]+; .*HttpOnly; SameSite=Lax/);
  });
  it('nimmt keine gefälschten oder fremden Tokens', async () => {
    for (const claims of [{ aud: 'andere-app' }, { iss: 'https://evil.example' }, { nonce: 'alt' }]) {
      idp.tamper.claims = claims;
      expect(await new Browser().sso('anna@firma.at'), JSON.stringify(claims)).toBe('/#sso=fehler');
    }
    delete idp.tamper.claims;
    idp.tamper.key = (await generateKeyPair('RS256')).privateKey;
    expect(await new Browser().sso('anna@firma.at')).toBe('/#sso=fehler');
  });
  it('ein abgelaufenes Geheimnis steht im Protokoll und lässt sich ersetzen', async () => {
    await admin.call('PUT', `/sso/providers/${provider}`, { name: 'Firma', mfa: false, secret: 'alt' });
    expect(await new Browser().sso('anna@firma.at')).toBe('/#sso=fehler');
    expect(await log()).toContain('invalid_client: Geheimnis abgelaufen');
    await admin.call('PUT', `/sso/providers/${provider}`, { name: 'Firma', mfa: false, secret: idp.secret });
    expect(await new Browser().sso('anna@firma.at')).toBe('/');
  });
});

describe('Zweiter Faktor und SSO', () => {
  it('fragt nach dem eigenen Code, außer der Anbieter prüft ihn', async () => {
    const { token } = await invite('eva');
    const b = new Browser();
    await b.sso('eva@firma.at', { invite: token });
    const { secret } = (await b.call('POST', '/auth/second/start', {})).body;
    await b.call('POST', '/auth/second/finish', { code: codeAt(secret, stepNow()) });

    const c = new Browser();
    expect(await c.sso('eva@firma.at')).toBe('/');
    expect(await c.state()).toMatchObject({ user: null, waiting: true, tenants: [] });
    expect((await c.call('GET', '/ai-keys')).status).toBe(401);
    expect((await c.call('POST', '/auth/sso/code', { code: '000000' })).status).toBe(401);
    const before = c.jar.get('infradesk');
    expect((await c.call('POST', '/auth/sso/code', { code: codeAt(secret, stepNow() + 1) })).status).toBe(200);
    expect(c.jar.get('infradesk')).not.toBe(before);
    expect(await c.state()).toMatchObject({ user: { name: 'eva' }, waiting: false });

    await setMfa(true);
    const d = new Browser();
    await d.sso('eva@firma.at');
    expect((await d.state()).user.name).toBe('eva');
    await setMfa(false);
  });
  it('das Warten auf den Code läuft nach 10 Minuten ab', async () => {
    const b = new Browser();
    await b.sso('eva@firma.at');
    await db.system((q) => q("update sessions set created_at = now() - interval '11 minutes' where pending"));
    expect((await b.state()).waiting).toBe(false);
    expect((await b.call('POST', '/auth/sso/code', { code: '000000' })).status).toBe(401);
  });

  it('auf einem Server ersetzt ein Anbieter mit zweitem Faktor den eigenen, sonst bleibt er Pflicht', async () => {
    const free = await serve(new Config());
    await free.app.close();
    const url = `http://localhost:${free.port}`;
    const server = await createApp(db, undefined, undefined, Config.from(url), vault);
    await server.listen(free.port, '127.0.0.1');
    try {
      const b = new Browser(() => url);
      await b.sso('anna@firma.at');
      expect(await b.state()).toMatchObject({ setup: true, tenants: [] });
      expect((await b.call('GET', '/ai-keys')).status).toBe(403);
      await setMfa(true);
      expect(await b.state()).toMatchObject({ setup: false });
      const key = (await b.call('POST', '/ai-keys', { name: 'PC' })).body.token;
      const auth = server.get(AuthService);
      expect((await auth.byAiKey(key))?.name).toBe('anna');
      await setMfa(false);
      expect(await auth.byAiKey(key)).toBeUndefined();
      expect((await b.call('GET', '/ai-keys')).status).toBe(403);
    } finally {
      await server.close();
    }
  });
});

describe('Anbieter entfernen', () => {
  it('meldet ab, wer darüber kam, und lässt andere in Ruhe', async () => {
    const b = new Browser();
    await b.sso('anna@firma.at');
    expect((await b.call('DELETE', `/sso/providers/${provider}`)).status).toBe(403);
    expect((await admin.call('DELETE', `/sso/providers/${provider}`)).status).toBe(200);
    expect(await b.state()).toMatchObject({ user: null, sso: [] });
    expect((await admin.state()).user.name).toBe('Dominik');
    expect((await b.call('POST', '/auth/sso/start', { provider })).status).toBe(404);
  });
});
