import { spawn } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import type { INestApplication } from '@nestjs/common';
import { RequestMethod } from '@nestjs/common';
import type { Change, Doc } from '@infradesk/model';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiController } from '../src/api.controller';
import { createApp } from '../src/app';
import { AuthController } from '../src/auth.controller';
import { SsoController } from '../src/sso.controller';
import { Db } from '../src/db';
import { base32, codeAt, stepNow } from '../src/totp';
import { openTestDb } from './database';

let db: Db;
let app: INestApplication;
let origin: string;
const SECRET = 'Lange Leitung 42';

/** Ein Browser: merkt sich das Cookie */
class Browser {
  cookie = '';
  async call<T = any>(method: string, path: string, body?: unknown) {
    const res = await fetch(`${origin}/api${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(this.cookie && { cookie: this.cookie }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0]!;
    return { status: res.status, body: (await res.json()) as T, set };
  }
  login = (login: string, password = SECRET) => this.call('POST', '/auth/login', { login, password });
}
const admin = new Browser();
let alpha: string;
let beta: string;
const person = (id: string): Change => ({ kind: 'person', id, base: 0, data: { id, name: id, role: '' } });

/** Legt einen Benutzer an und wählt sein Passwort über den Link */
async function invite(login: string, more: object = {}) {
  const input = { name: login, login, admin: false, disabled: false, roles: {}, ...more };
  const { status, body } = await admin.call('POST', '/users', input);
  expect(status).toBe(201);
  const browser = new Browser();
  expect((await browser.call('POST', '/auth/accept', { token: body.token, password: SECRET })).status).toBe(200);
  return { id: body.id as string, browser, input, token: body.token as string };
}

beforeAll(async () => {
  db = await openTestDb();
  app = await createApp(db);
  await app.listen(0, '127.0.0.1');
  origin = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  await admin.call('PUT', '/me', { name: 'Dominik' });
  alpha = (await admin.call('POST', '/tenants', { name: 'Alpha', template: 'demo' })).body.id;
  beta = (await admin.call('POST', '/tenants', { name: 'Beta', template: 'empty' })).body.id;
});
afterAll(async () => {
  await app.close();
  await db.close();
});

describe('Anmeldung einrichten', () => {
  it('geht vorher ohne Passwort, danach nicht mehr', async () => {
    expect((await new Browser().call('GET', `/tenants/${alpha}/plan`)).status).toBe(200);
    expect((await admin.call('POST', '/users', { name: 'X', login: 'xx', admin: false, disabled: false, roles: {} })).status).toBe(409);
    for (const password of ['kurz', 'aaaaaaaaaaaaaaaa', 'dominik-dominik']) expect((await admin.call('POST', '/auth/enable', { login: 'dominik', password })).status).toBe(422);
    const { status, set } = await admin.call('POST', '/auth/enable', { login: 'dominik', password: SECRET });
    expect(status).toBe(200);
    expect(set).toMatch(/HttpOnly/i);
    expect(set).toMatch(/SameSite=Strict/i);
    expect((await admin.call('GET', '/state')).body).toMatchObject({ login: true, user: { name: 'Dominik', admin: true } });
    expect((await new Browser().call('GET', '/state')).body).toEqual({ login: true, server: false, secondRequired: false, setup: false, waiting: false, sso: [], user: null, tenants: [] });
    expect((await new Browser().call('POST', '/auth/enable', { login: 'boese', password: SECRET })).status).not.toBe(200);
    expect((await new Browser().call('PUT', '/me', { name: 'Böse' })).status).toBe(401);
  });

  it('speichert weder Passwort noch Sitzung im Klartext', async () => {
    const rows = await db.system(async (q) => JSON.stringify([await q('select * from users'), await q('select * from sessions')]));
    expect(rows).not.toContain(SECRET);
    expect(rows).not.toContain(admin.cookie.split('=')[1]);
  });
});

describe('Jede Adresse', () => {
  const routes = [ApiController, AuthController, SsoController].flatMap((c) =>
    Object.getOwnPropertyNames(c.prototype)
      .map((k) => (c.prototype as unknown as Record<string, object>)[k]!)
      .filter((f) => Reflect.hasMetadata('method', f))
      .map((f) => ({ path: String(Reflect.getMetadata('path', f)), method: RequestMethod[Reflect.getMetadata('method', f) as number]!, need: Reflect.getMetadata('need', f) as string })),
  );
  const url = (path: string) => `/${path.replace(':id', alpha).replace(/:\w+/g, '00000000-0000-4000-8000-000000000000')}`;

  it('nennt, wer sie aufrufen darf', () => {
    expect(routes.length).toBeGreaterThan(25);
    for (const r of routes) expect(r.need, r.path).toBeTruthy();
    expect(routes.filter((r) => r.need === 'public').map((r) => r.path).sort()).toEqual(['auth/accept', 'auth/enable', 'auth/invite', 'auth/login', 'auth/logout', 'auth/sso/callback', 'auth/sso/code', 'auth/sso/start', 'me', 'state']);
  });
  it('ist ohne Anmeldung gesperrt', async () => {
    for (const r of routes.filter((x) => x.need !== 'public')) expect((await new Browser().call(r.method, url(r.path), r.method === 'GET' ? undefined : {})).status, r.path).toBe(401);
  });
  it('verrät Fremden nichts über einen Kunden', async () => {
    const { browser } = await invite('fremd', { roles: { [beta]: 'edit' } });
    for (const r of routes.filter((x) => ['view', 'edit'].includes(x.need))) expect((await browser.call(r.method, url(r.path), r.method === 'GET' ? undefined : {})).status, r.path).toBe(404);
    for (const r of routes.filter((x) => x.need === 'admin')) expect((await browser.call(r.method, url(r.path), r.method === 'GET' ? undefined : {})).status, r.path).toBe(403);
    expect((await browser.call('GET', '/state')).body.tenants.map((t: { name: string }) => t.name)).toEqual(['Beta']);
  });
});

describe('Rechte je Kunde', () => {
  it('ansehen heißt nur ansehen, bearbeiten steht mit Namen im Protokoll', async () => {
    const { id, browser, input } = await invite('eva', { roles: { [alpha]: 'view', [beta]: 'edit' } });
    const plan = await browser.call<{ doc: Doc; role: string }>('GET', `/tenants/${alpha}/plan`);
    expect(plan.body.role).toBe('view');
    expect((await browser.call('POST', `/tenants/${alpha}/changes`, { changes: [person('p-eva')] })).status).toBe(403);
    expect((await browser.call('POST', `/tenants/${beta}/changes`, { changes: [person('p-eva')] })).status).toBe(200);
    expect((await browser.call('GET', `/tenants/${beta}/log`)).body[0].actor).toBe('eva');

    // Entzogene Rechte gelten sofort, ohne neue Anmeldung
    await admin.call('PUT', `/users/${id}`, { ...input, roles: { [beta]: 'view' } });
    expect((await browser.call('GET', `/tenants/${alpha}/plan`)).status).toBe(404);
    expect((await browser.call('POST', `/tenants/${beta}/changes`, { changes: [person('p2')] })).status).toBe(403);
  });

  it('gesperrte Benutzer sind sofort draußen', async () => {
    const { id, browser, input } = await invite('weg', { roles: { [alpha]: 'edit' } });
    const key = (await browser.call('POST', '/ai-keys', { name: 'PC' })).body.token;
    await admin.call('PUT', `/users/${id}`, { ...input, disabled: true });
    expect((await browser.call('GET', `/tenants/${alpha}/plan`)).status).toBe(401);
    expect((await browser.login('weg')).status).toBe(401);
    expect((await mcp(key)).status).toBe(401);
    expect((await admin.call('POST', `/users/${id}/invite`)).status).toBe(422);
  });

  it('der letzte Administrator kann sich nicht aussperren', async () => {
    const { body } = await admin.call('GET', '/state');
    const me = { name: 'Dominik', login: 'dominik', admin: true, disabled: false, roles: {} };
    await admin.call('POST', '/users', { ...me, name: 'Ohne Passwort', login: 'zweiter' });
    for (const change of [{ admin: false }, { disabled: true }]) expect((await admin.call('PUT', `/users/${body.user.id}`, { ...me, ...change })).status).toBe(422);
    expect((await admin.call('GET', '/users')).status).toBe(200);
  });
});

describe('Anmelden', () => {
  it('bremst nach falschen Passwörtern, auch wenn sie gleichzeitig kommen', async () => {
    await invite('brems');
    const res = await Promise.all(Array.from({ length: 9 }, () => new Browser().login('brems', 'falsches Passwort')));
    expect(res.map((r) => r.status).sort()).toEqual([401, 401, 401, 401, 401, 429, 429, 429, 429]);
    expect((await new Browser().login('brems')).status).toBe(429);
    // Andere sind nicht betroffen
    expect((await new Browser().login('DOMINIK')).status).toBe(200);
  });
  it('unterscheidet nach außen nicht zwischen falschem Namen und falschem Passwort', async () => {
    const a = await new Browser().login('gibtsnicht');
    const b = await new Browser().login('dominik', 'falsches Passwort');
    expect([a.status, a.body]).toEqual([b.status, b.body]);
  });
  it('Abmelden beendet die Sitzung auch auf dem Server', async () => {
    const b = new Browser();
    await b.login('dominik');
    const old = b.cookie;
    await b.call('POST', '/auth/logout');
    b.cookie = old;
    expect((await b.call('GET', '/users')).status).toBe(401);
  });
  it('läuft nach 12 Stunden ohne Nutzung ab', async () => {
    const b = new Browser();
    await b.login('dominik');
    await db.system((q) => q("update sessions set used_at = now() - interval '11 hours'"));
    // Ein nur offenes Fenster zählt nicht als Nutzung
    expect((await b.call('GET', `/tenants/${alpha}/version`)).status).toBe(200);
    await db.system((q) => q("update sessions set used_at = used_at - interval '2 hours'"));
    expect((await b.call('GET', `/tenants/${alpha}/version`)).status).toBe(401);
    await admin.login('dominik');
  });
  it('neues Passwort beendet alle anderen Sitzungen', async () => {
    const { browser } = await invite('neu');
    const other = new Browser();
    await other.login('neu');
    expect((await browser.call('POST', '/auth/password', { current: 'stimmt nicht', next: `${SECRET}!` })).status).toBe(422);
    expect((await browser.call('POST', '/auth/password', { current: SECRET, next: `${SECRET}!` })).status).toBe(200);
    expect((await browser.call('GET', '/ai-keys')).status).toBe(200);
    expect((await other.call('GET', '/ai-keys')).status).toBe(401);
  });
});

describe('Zweiter Faktor', () => {
  it('ist freiwillig, gilt nach einem richtigen Code und lässt sich mit Passwort entfernen', async () => {
    const { id, browser, token } = await invite('faktor');
    expect(token).toBeTruthy();
    const { secret, uri } = (await browser.call('POST', '/auth/second/start', {})).body;
    expect(uri).toContain('otpauth://totp/InfraDesk%3Afaktor');
    expect((await browser.call('POST', '/auth/second/finish', { code: '000' })).status).toBe(422);
    // Solange er nicht bestätigt ist, geht die Anmeldung wie bisher
    expect((await new Browser().login('faktor')).body).toEqual({});
    // Springt die Uhr mittendrin weiter, bleibt es bei diesem Zeitschritt
    const step = stepNow();
    const { codes } = (await browser.call('POST', '/auth/second/finish', { code: codeAt(secret, step) })).body;
    expect(codes).toHaveLength(8);

    const b = new Browser();
    const login = (code?: string) => b.call('POST', '/auth/login', { login: 'faktor', password: SECRET, code });
    expect((await login()).body).toEqual({ code: true });
    expect(b.cookie).toBe('');
    // Der beim Einrichten benutzte Code gilt nicht noch einmal
    expect((await login(codeAt(secret, step))).status).toBe(401);
    expect((await login(codeAt(secret, step + 1))).status).toBe(200);
    expect((await login(codes[0].toUpperCase())).status).toBe(200);
    expect((await login(codes[0])).status).toBe(401);

    // Ein Link für ein neues Passwort umgeht ihn nicht
    const link = (await admin.call('POST', `/users/${id}/invite`)).body.token;
    const other = new Browser();
    expect((await other.call('POST', '/auth/accept', { token: link, password: SECRET })).status).toBe(200);
    expect(other.cookie).toBe('');
    expect((await login(codes[1])).status).toBe(200);
    expect((await b.call('POST', '/auth/second/start', {})).status).toBe(422);
    expect((await b.call('POST', '/auth/second/remove', { password: SECRET })).status).toBe(200);
    expect((await new Browser().login('faktor')).body).toEqual({});
  });
  it('erzeugt dieselben Codes wie RFC 6238', () => {
    const secret = base32(Buffer.from('12345678901234567890'));
    for (const [time, code] of [[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [20000000000, '353130']] as const) expect(codeAt(secret, stepNow(time * 1000))).toBe(code);
  });
});

describe('Einladungslinks', () => {
  it('gelten nur einmal, und nur der neueste', async () => {
    const { id, token } = await invite('link');
    expect((await new Browser().call('POST', '/auth/accept', { token, password: SECRET })).status).toBe(404);
    const one = (await admin.call('POST', `/users/${id}/invite`)).body.token;
    const two = (await admin.call('POST', `/users/${id}/invite`)).body.token;
    expect((await new Browser().call('POST', '/auth/invite', { token: one })).status).toBe(404);
    expect((await new Browser().call('POST', '/auth/invite', { token: two })).body).toEqual({ name: 'link', login: 'link', sso: false });
    // Bis der Link benutzt ist, gilt das alte Passwort
    expect((await new Browser().login('link')).status).toBe(200);
    await db.system((q) => q("update invites set expires_at = now() - interval '1 minute'"));
    expect((await new Browser().call('POST', '/auth/accept', { token: two, password: SECRET })).status).toBe(404);
  });
});

const mcp = async (key?: string, name = 'list_customers', args = {}) => {
  const res = await fetch(`${origin}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(key && { authorization: `Bearer ${key}` }) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  return { status: res.status, text: await res.text() };
};

describe('KI mit Schlüssel', () => {
  it('sieht und darf nur, was der Benutzer darf', async () => {
    for (const id of [alpha, beta]) await admin.call('PUT', `/tenants/${id}/ai`, { ai: 'log' });
    const { browser } = await invite('ki', { roles: { [alpha]: 'view' } });
    const key = (await browser.call('POST', '/ai-keys', { name: 'Laptop' })).body.token as string;
    expect((await mcp()).status).toBe(401);
    expect((await mcp('ifd_falsch')).status).toBe(401);
    const list = await mcp(key);
    expect(list.text).toContain('Alpha');
    expect(list.text).not.toContain('Beta');
    const args = { customer: 'Alpha', title: 'x', operations: [{ op: 'add_person', name: 'Eva' }] };
    expect((await mcp(key, 'propose_changes', args)).text).toContain('nur ansehen');
    expect((await mcp(key, 'log_maintenance', { customer: 'Alpha', target: 'SW-01', note: 'x' })).text).toContain('nur ansehen');
    expect((await mcp(key, 'get_plan', { customer: 'Beta' })).text).toContain('Kein freigegebener Kunde');

    const [mine] = (await browser.call('GET', '/ai-keys')).body;
    expect(mine).toMatchObject({ name: 'Laptop', usedAt: expect.any(String) });
    expect((await admin.call('DELETE', `/ai-keys/${mine.id}`)).status).toBe(404);
    expect((await browser.call('DELETE', `/ai-keys/${mine.id}`)).status).toBe(200);
    expect((await mcp(key)).status).toBe(401);
  });

  it('Claude Desktop reicht den Schlüssel weiter', async () => {
    const key = (await admin.call('POST', '/ai-keys', { name: 'Desktop' })).body.token as string;
    const child = spawn('node', [fileURLToPath(new URL('../mcp-stdio.mjs', import.meta.url)), `${origin}/mcp`], { env: { ...process.env, INFRADESK_KEY: key } });
    const answer = new Promise<string>((done) => child.stdout.once('data', (d) => done(String(d))));
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_customers', arguments: {} } })}\n`);
    expect(await answer).toContain('Alpha');
    child.kill();
  });
});

describe('Zugriffsprotokoll', () => {
  it('hält Anmeldungen und Rechte fest, aber keine unbekannten Eingaben', async () => {
    const log = JSON.stringify((await admin.call('GET', '/access-log')).body);
    for (const text of ['Anmeldung eingerichtet', 'Anmeldung fehlgeschlagen', 'Benutzer eva angelegt: Alpha ansehen, Beta bearbeiten', 'Benutzer weg geändert: gesperrt', 'KI-Zugriff auf Alpha']) expect(log).toContain(text);
    expect(log).not.toContain('gibtsnicht');
  });
  it('Kundendaten kommen weiter nicht an die Benutzer heran', async () => {
    for (const table of ['users', 'sessions', 'members', 'invites', 'ai_keys', 'access_log'])
      await expect(db.tenant(alpha, (q) => q(`select * from ${table}`))).rejects.toThrow(/permission denied/);
  });
});
