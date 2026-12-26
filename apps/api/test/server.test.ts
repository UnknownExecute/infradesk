import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { AuthService } from '../src/auth.service';
import { Config } from '../src/config';
import { Db } from '../src/db';
import { codeAt, stepNow } from '../src/totp';
import { openTestDb } from './database';

const URL_ = 'https://infradesk.example.at';
const SECRET = 'Lange Leitung 42';
let db: Db;
let app: INestApplication;
let port: number;
let cookie = '';

/** Wie der Webserver davor: verbindet sich lokal, nennt aber die öffentliche Adresse */
const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Promise<{ status: number; body: any; headers: Record<string, any> }>((done, fail) => {
    const req = request({ port, host: '127.0.0.1', method, path, headers: { host: 'infradesk.example.at', 'content-type': 'application/json', ...(cookie && { cookie }), ...headers } }, (res) => {
      let text = '';
      res.on('data', (d) => (text += d));
      res.on('end', () => {
        const set = res.headers['set-cookie']?.[0];
        if (set) cookie = set.split(';')[0]!;
        done({ status: res.statusCode!, body: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : text, headers: res.headers });
      });
    });
    req.on('error', fail);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });

beforeAll(async () => {
  db = await openTestDb();
  app = await createApp(db, undefined, undefined, Config.from(URL_));
  await app.listen(0, '127.0.0.1');
  port = (app.getHttpServer().address() as AddressInfo).port;
});
afterAll(async () => {
  await app.close();
  await db.close();
});

describe('Auf einem Server', () => {
  it('lässt sich nichts ohne Anmeldung einrichten', async () => {
    expect((await call('GET', '/api/state')).body).toEqual({ login: true, server: true, secondRequired: true, setup: false, waiting: false, sso: [], user: null, tenants: [] });
    expect((await call('PUT', '/api/me', { name: 'Fremd' })).status).toBe(401);
    expect((await call('POST', '/api/auth/enable', { login: 'fremd', password: SECRET })).status).toBe(409);
    expect((await call('POST', '/api/tenants', { name: 'X', template: 'demo' })).status).toBe(401);
  });

  it('antwortet nur unter der eigenen Adresse und nur der eigenen Seite', async () => {
    expect((await call('GET', '/api/state', undefined, { host: 'evil.example' })).status).toBe(403);
    expect((await call('GET', '/api/state', undefined, { origin: 'http://localhost:5190' })).status).toBe(403);
    const { status, headers } = await call('GET', '/api/state', undefined, { origin: URL_ });
    expect(status).toBe(200);
    expect(headers['strict-transport-security']).toBeTruthy();
    expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(headers['cache-control']).toBe('no-store');
    expect(headers['x-powered-by']).toBeUndefined();
  });

  it('der erste Administrator kommt nur mit zweitem Faktor an Daten', async () => {
    const auth = app.get(AuthService);
    const { token } = await auth.createFirst('Dominik', 'dominik');
    const { headers } = await call('POST', '/api/auth/accept', { token, password: SECRET });
    expect(headers['set-cookie'][0]).toMatch(/^__Host-infradesk=.*Secure/i);
    await expect(auth.createFirst('Zweiter', 'zweiter')).rejects.toThrow('schon einen Administrator');

    expect((await call('GET', '/api/state')).body).toMatchObject({ setup: true, tenants: [], user: { name: 'Dominik' } });
    for (const path of ['users', 'ai-keys', 'access-log']) expect((await call('GET', `/api/${path}`)).status).toBe(403);
    expect((await call('POST', '/api/tenants', { name: 'X', template: 'demo' })).status).toBe(403);

    const { secret } = (await call('POST', '/api/auth/second/start', {})).body;
    expect((await call('POST', '/api/auth/second/finish', { code: codeAt(secret, stepNow()) })).body.codes).toHaveLength(8);
    expect((await call('GET', '/api/users')).status).toBe(200);
    expect((await call('POST', '/api/auth/second/remove', { password: SECRET })).status).toBe(409);
  });

  it('forscht das Netz des Servers nicht aus', async () => {
    const { id } = (await call('POST', '/api/tenants', { name: 'Muster', template: 'demo' })).body;
    expect((await call('POST', `/api/tenants/${id}/scan`, { network: '10.0.0.0/24' })).status).toBe(409);
    expect((await call('POST', `/api/tenants/${id}/services/check`)).status).toBe(409);
    expect((await call('GET', `/api/tenants/${id}/scan`)).body.networks).toEqual([]);
  });

  it('gibt das Verbindungsprogramm heraus, KI nur mit Schlüssel', async () => {
    expect((await call('GET', '/api/ai-setup')).body.script).toBeNull();
    expect((await call('GET', '/api/mcp-stdio.mjs')).body).toContain('INFRADESK_KEY');
    expect((await call('POST', '/mcp', {})).status).toBe(401);
  });

  it('durch einen SSH-Tunnel geht es ohne HTTPS, aber nur auf localhost', () => {
    const config = Config.from('http://localhost:5290');
    expect([config.server, config.https, config.cookie]).toEqual([true, false, 'infradesk-server']);
  });

  it('nur ein Testserver im eigenen Netz geht ohne zweiten Faktor und ohne HTTPS', () => {
    const config = Config.from('http://10.10.71.53:5290', 'on');
    expect([config.secondRequired, config.https, config.cookie]).toEqual([false, false, 'infradesk-server']);
    expect(() => Config.from('http://10.10.71.53:5290', '')).toThrow('INFRADESK_URL');
    expect(() => Config.from('http://8.8.8.8', 'on')).toThrow('INFRADESK_URL');
    expect(Config.from('http://localhost:5290', 'on').secondRequired).toBe(false);
    expect(Config.from('http://localhost:5290', '').secondRequired).toBe(true);
    expect(() => Config.from(URL_, 'on')).toThrow('nur mit localhost');
  });

  it('eine falsche Adresse fällt sofort auf', () => {
    for (const url of ['http://infradesk.example.at', 'infradesk.example.at', 'https://example.at/infradesk']) expect(() => Config.from(url)).toThrow('INFRADESK_URL');
  });
});
