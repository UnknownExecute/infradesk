import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { checkUrl, runAgent } from '../src/agent';
import { AgentsService } from '../src/agents.service';
import { createApp } from '../src/app';
import { AuthService } from '../src/auth.service';
import { Config } from '../src/config';
import { Db } from '../src/db';
import type { Network } from '../src/network';
import { READERS } from '../src/readers';
import { WatchService } from '../src/watch.service';
import { openTestDb } from './database';

/** Das Netz beim Kunden. Der Server selbst sieht davon nichts. */
const lan: Record<string, number[]> = { '10.0.1.11': [22, 443], '10.0.40.31': [5432] };
const customer: Network = {
  resolve: async (host) => host,
  ping: async (ip) => ip in lan,
  port: async (ip, port) => (lan[ip]?.includes(port) ? 'open' : 'silent'),
  neighbours: async () => new Map(),
  name: async () => undefined,
};
const forbidden = async () => {
  throw new Error('Der Server darf das Netz nicht selbst abfragen');
};
const nothing: Network = { resolve: forbidden, ping: forbidden, port: forbidden, neighbours: forbidden, name: forbidden };

let db: Db;
let app: INestApplication;
let origin: string;
let cookie = '';
let id: string;
let watch: WatchService;
const stops: AbortController[] = [];
const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(`${origin}/api${path}`, { method, headers: { 'content-type': 'application/json', cookie, ...headers }, body: body ? JSON.stringify(body) : undefined });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0]!;
  return { status: res.status, body: (await res.json()) as any };
};
const at = (rest: string) => `/tenants/${id}${rest}`;
const agents = async () => (await call('GET', at('/agents'))).body;
const open = async () => (await call('GET', at('/alerts'))).body.alerts.filter((a: any) => !a.resolvedAt);
const launch = (key: string, net = customer) => {
  const stop = new AbortController();
  stops.push(stop);
  void runAgent({ url: new URL(origin), key, net, signal: stop.signal });
  return stop;
};
/** Als wäre so viel Zeit vergangen */
const later = (minutes: number) => db.tenant(id, (q) => q('update connections set tried_at = tried_at - make_interval(mins => $1)', [minutes]));

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  process.env.EOL_URL = 'http://127.0.0.1:1';
  db = await openTestDb();
  app = await createApp(db, undefined, nothing, Config.from('http://localhost:5290', 'on'));
  await app.listen(0, '127.0.0.1');
  origin = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  watch = app.get(WatchService);
  const auth = app.get(AuthService);
  const { token } = await auth.createAccount({ name: 'Server' }, { name: 'Test', login: 'test', admin: true, disabled: false, roles: {} });
  await auth.acceptInvite(token, 'Lange Leitung 42');
  await call('POST', '/auth/login', { login: 'test', password: 'Lange Leitung 42' });
  id = (await call('POST', '/tenants', { name: 'Fern', template: 'demo' })).body.id;
});
afterAll(async () => {
  for (const s of stops) s.abort();
  await app.close();
  await db.close();
  vi.restoreAllMocks();
});

describe('Programm beim Kunden', () => {
  let agent: { id: string; token: string };
  let stop: AbortController;

  it('ohne Programm scannt der Server nicht', async () => {
    expect((await call('POST', at('/scan'), { network: '10.0.1.0/24' })).status).toBe(409);
    expect((await call('POST', at('/services/check'))).status).toBe(409);
  });

  it('verbindet sich mit seinem Schlüssel', async () => {
    agent = (await call('POST', at('/agents'), { name: 'Büro Linz' })).body;
    expect(await agents()).toMatchObject([{ name: 'Büro Linz', online: false, seenAt: null }]);
    expect((await call('POST', at('/scan'), { network: '10.0.1.0/24', agent: agent.id })).body.message).toContain('nicht verbunden');
    stop = launch(agent.token);
    await expect.poll(async () => (await agents())[0]).toMatchObject({ online: true, version: expect.stringMatching(/^\d+\.\d+/) });
    expect(JSON.stringify(await agents())).not.toMatch(/hash|ifa_/);
    expect(JSON.stringify(await db.system((q) => q('select * from agents')))).not.toContain(agent.token);
  });

  it('sucht im Netz des Kunden', async () => {
    expect((await call('POST', at('/scan'), { network: '10.0.1.0/28', agent: agent.id })).status).toBe(201);
    await expect.poll(async () => (await call('GET', at('/scan'))).body.running, { timeout: 5000 }).toBeUndefined();
    const { hosts, last } = (await call('GET', at('/scan'))).body;
    expect(last.error).toBeNull();
    expect(hosts.map((h: any) => [h.ip, h.ports])).toEqual([['10.0.1.11', [22, 443]]]);
  });

  it('bricht einen Scan auf Wunsch ab', async () => {
    const ping = vi.spyOn(customer, 'ping').mockImplementation(() => new Promise((r) => setTimeout(() => r(false), 100)));
    await call('POST', at('/scan'), { network: '10.0.0.0/22', agent: agent.id });
    await call('POST', at('/scan/stop'));
    await expect.poll(async () => (await call('GET', at('/scan'))).body.running, { timeout: 10_000 }).toBeUndefined();
    expect((await call('GET', at('/scan'))).body.last.error).toContain('vorzeitig');
    expect(ping.mock.calls.length).toBeLessThan(900);
    ping.mockRestore();
  }, 15_000);

  it('bekommt nur Arbeit des eigenen Kunden und kommt sonst nirgends hin', async () => {
    const other = (await call('POST', '/tenants', { name: 'Anderer', template: 'empty' })).body.id;
    expect((await call('GET', `/tenants/${other}/agents`)).body).toEqual([]);
    expect((await call('POST', `/tenants/${other}/scan`, { network: '10.0.1.0/24', agent: agent.id })).status).toBe(404);
    expect((await call('POST', `/tenants/${other}/connections/check`, { kind: 'proxmox', address: '10.0.1.5', agent: agent.id })).status).toBe(404);
    const as = (key: string) => ({ cookie: '', authorization: `Bearer ${key}` });
    expect((await call('GET', at('/plan'), undefined, as(agent.token))).status).toBe(401);
    expect((await call('POST', '/agent/next', { computer: 'x', version: '1', networks: [] }, as('falsch'))).status).toBe(401);
    // Ein zweites Programm kann fremde Ergebnisse nicht fälschen
    const second = (await call('POST', `/tenants/${other}/agents`, { name: 'Zweites' })).body;
    const service = app.get(AgentsService);
    const asked = service.ask(second.id, { do: 'ports', list: [] });
    const job = (await service.next(second.id, { computer: '', version: '', networks: [] }, new AbortController().signal))!;
    service.finish(agent.id, job.id, { result: { open: ['gefälscht'] } });
    service.finish(second.id, job.id, { result: { open: 'kaputt' } });
    await expect(asked).rejects.toThrow('unverständliche Antwort');
  });

  it('ruft Anbindungen regelmäßig ab und warnt', async () => {
    let state: 'up' | 'down' | 'broken' = 'up';
    const secrets: string[] = [];
    const read = vi.spyOn(READERS, 'opnsense').mockImplementation(async (_, access) => {
      secrets.push(access.secret);
      if (state === 'broken') throw new (await import('../src/device-client')).DeviceError('10.0.1.1:443 antwortet nicht.');
      return { machines: [{ key: 'fw', category: 'firewall', name: 'fw', ip: '10.0.1.1', online: true, services: [] }], tunnels: [{ machine: 'fw', name: 'Neuer Tunnel', type: 'ipsec', up: state === 'up' }], notes: [] };
    });
    const { body: c } = await call('POST', at('/connections'), { kind: 'opnsense', address: '10.0.1.1', user: 'k', secret: 'geheim', agent: agent.id, every: 15 });
    expect(c).toMatchObject({ error: null, every: 15, agentId: agent.id });
    expect(secrets).toEqual(['geheim']);
    const mine = async () => (await open()).filter((a: any) => /^(tunnel|connection)/.test(a.key));

    // Noch nicht an der Reihe
    await watch.tick();
    expect(read).toHaveBeenCalledTimes(1);
    state = 'down';
    await later(15);
    await watch.tick();
    expect(read).toHaveBeenCalledTimes(2);
    expect(await mine()).toMatchObject([{ level: 'bad', title: 'Tunnel Neuer Tunnel ist getrennt', mutedBy: null }]);

    const [alert] = await mine();
    await call('POST', at('/alerts/mute'), { key: alert.key, muted: true });
    const before = (await call('GET', '/alerts')).body[id].bad;
    await call('POST', at('/alerts/mute'), { key: alert.key, muted: false });
    expect((await call('GET', '/alerts')).body[id].bad).toBe(before + 1);

    // Wieder da: behoben, und beim nächsten Mal wieder neu
    state = 'up';
    await later(15);
    await watch.tick();
    expect(await mine()).toEqual([]);
    expect((await call('GET', at('/alerts'))).body.alerts.find((a: any) => a.key === alert.key).resolvedAt).toBeTruthy();

    // Ein einzelner Fehlschlag warnt nicht, der zweite kommt schon nach zwei Minuten
    state = 'broken';
    await later(15);
    await watch.tick();
    expect(await mine()).toEqual([]);
    await later(2);
    await watch.tick();
    expect(await mine()).toMatchObject([{ level: 'warn', title: 'OPNsense 10.0.1.1 lässt sich nicht abrufen', text: '10.0.1.1:443 antwortet nicht.' }]);
    await later(2);
    await watch.tick();
    expect(read).toHaveBeenCalledTimes(5);

    expect((await call('PUT', at(`/connections/${c.id}`), { every: 0 })).body.every).toBe(0);
    await later(9999);
    await watch.tick();
    expect(read).toHaveBeenCalledTimes(5);
    expect((await call('PUT', at(`/connections/${c.id}`), { every: 7 })).status).toBe(400);
    expect((await call('DELETE', at(`/agents/${agent.id}`))).body.message).toContain('noch Anbindungen');
    await call('DELETE', at(`/connections/${c.id}`));
    read.mockRestore();
  });

  it('meldet Dienste, die nicht mehr antworten', async () => {
    const checked = (watch as unknown as { checked: Map<string, number> }).checked;
    const dead = async () => (await open()).filter((a: any) => a.key.startsWith('port:')).map((a: any) => a.title);
    checked.clear();
    await watch.tick();
    // Was noch nie geantwortet hat, ist vielleicht nur falsch eingetragen
    expect(await dead()).toEqual([]);
    delete lan['10.0.40.31'];
    checked.clear();
    await watch.tick();
    expect(await dead()).toEqual([]);
    await watch.tick();
    expect(await dead()).toEqual(['PostgreSQL antwortet nicht']);
  });

  it('meldet, wenn das Programm selbst ausfällt', async () => {
    stop.abort();
    const silent = async () => (await open()).filter((a: any) => a.key.startsWith('agent:'));
    expect(await silent()).toEqual([]);
    (app.get(AgentsService) as unknown as { seen: Map<string, number> }).seen.clear();
    await db.system((q) => q("update agents set seen_at = now() - interval '11 minutes'"));
    expect(await silent()).toMatchObject([{ level: 'bad', title: 'Programm „Büro Linz“ meldet sich nicht' }]);
  });

  it('läuft als einzelne Datei ohne weitere Pakete', async () => {
    const res = await fetch(`${origin}/api/agent/program`);
    expect(res.headers.get('content-type')).toContain('javascript');
    const file = join(mkdtempSync(join(tmpdir(), 'infradesk-programm-')), 'p.mjs');
    writeFileSync(file, await res.text());
    const fresh = (await call('POST', at(`/agents/${agent.id}/key`))).body;
    const child = spawn(process.execPath, [file], { env: { PATH: process.env.PATH, INFRADESK_URL: origin.replace('127.0.0.1', 'localhost'), INFRADESK_KEY: fresh.token } });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    await expect.poll(async () => (await agents())[0].online || out, { timeout: 10_000 }).toBe(true);
    const code = new Promise((r) => child.once('exit', r));
    child.kill('SIGTERM');
    expect(await code).toBe(0);
    expect((await call('DELETE', at(`/agents/${agent.id}`))).status).toBe(200);
  }, 15_000);

  it('schickt den Schlüssel nicht unverschlüsselt ins Internet', () => {
    expect(checkUrl('https://infradesk.example.at').hostname).toBe('infradesk.example.at');
    expect(checkUrl('http://10.0.0.5:5290').port).toBe('5290');
    for (const bad of ['http://infradesk.example.at', '', 'ftp://10.0.0.5']) expect(() => checkUrl(bad)).toThrow('https://');
  });
});
