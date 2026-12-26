import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { demoDoc, toEntities, type Change, type Doc } from '@infradesk/model';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { Db } from '../src/db';
import { openTestDb } from './database';

let db: Db;
let app: INestApplication;
let base: string;

/** Mit TEST_DATABASE_URL laufen dieselben Tests gegen einen PostgreSQL-Server. */
beforeAll(async () => {
  db = await openTestDb();
  app = await createApp(db);
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api`;
});
afterAll(async () => {
  await app.close();
  await db.close();
});

async function call<T = any>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as T };
}
const create = async (name: string, template = 'demo') => (await call('POST', '/tenants', { name, template })).body.id as string;
const plan = async (id: string) => (await call<{ doc: Doc; seq: number; revs: Record<string, number> }>('GET', `/tenants/${id}/plan`)).body;
const change = (id: string, ...changes: Change[]) => call('POST', `/tenants/${id}/changes`, { changes });

describe('Einrichtung', () => {
  it('verlangt zuerst einen Namen', async () => {
    expect((await call('GET', '/state')).body).toEqual({ login: false, server: false, secondRequired: false, setup: false, waiting: false, sso: [], user: null, tenants: [] });
    expect((await call('POST', '/tenants', { name: 'X', template: 'empty' })).status).toBe(400);
    expect((await call('PUT', '/me', { name: ' Dominik ' })).body.name).toBe('Dominik');
  });
  it('legt Kunden an und liefert den Plan vollständig zurück', async () => {
    const { doc } = await plan(await create('Alpha'));
    const expected = demoDoc();
    expect(doc.company).toBe('Alpha');
    expect(doc.cables).toEqual(expected.cables);
    expect(doc.history).toEqual(expected.history);
    expect(toEntities(doc)).toHaveLength(toEntities(expected).length);
  });
});

describe('Sicherheitsupdates', () => {
  it('merkt sich die Antwort und nennt nach außen nur das Produkt', async () => {
    const asked: string[] = [];
    const stub = createServer((req, res) => {
      asked.push(req.url!);
      if (!req.url!.includes('debian')) return void res.writeHead(404).end();
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ result: { releases: [{ name: '12', isEol: false, eolFrom: '2028-06-30', latest: { name: '12.9' } }, { name: '10', isEol: true }] } }));
    });
    await new Promise<void>((done) => stub.listen(0, '127.0.0.1', done));
    process.env.EOL_URL = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;
    const want = { debian: [{ cycle: '12', eol: '2028-06-30', latest: '12.9' }, { cycle: '10', eol: true }] };
    expect((await call('GET', '/support?products=debian,gibtsnicht')).body).toEqual(want);
    stub.close();
    expect((await call('GET', '/support?products=debian,gibtsnicht')).body).toEqual(want);
    expect(asked.sort()).toEqual(['/debian/', '/gibtsnicht/']);
    expect((await call('GET', '/support?products=../x')).status).toBe(400);
  });
});

describe('Änderungen', () => {
  it('werden gespeichert und mit Person und Vorher-Nachher protokolliert', async () => {
    const id = await create('Beta');
    const { doc, revs } = await plan(id);
    const sw = doc.devices.find((d) => d.name === 'SW-01')!;
    const res = await change(id, { kind: 'device', id: sw.id, base: revs[`device/${sw.id}`]!, data: { ...sw, name: 'SW-Neu' } });
    expect(res.status).toBe(200);
    expect((await plan(id)).doc.devices.find((d) => d.id === sw.id)!.name).toBe('SW-Neu');
    const [last, first] = (await call('GET', `/tenants/${id}/log`)).body;
    expect(last).toMatchObject({ actor: 'Dominik', source: 'ui', total: 1, changes: [{ before: { name: 'SW-01' }, after: { name: 'SW-Neu' } }] });
    expect(first.total).toBe(toEntities(doc).length);
    expect(first.changes).toHaveLength(20);
  });

  it('auf altem Stand werden abgelehnt, ohne etwas zu speichern', async () => {
    const id = await create('Gamma');
    const { doc, revs } = await plan(id);
    const [a, b] = doc.people as [Doc['people'][0], Doc['people'][0]];
    const edit = (p: typeof a, name: string): Change => ({ kind: 'person', id: p.id, base: revs[`person/${p.id}`]!, data: { ...p, name } });
    await change(id, edit(a, 'Erste'));
    const res = await change(id, edit(b, 'Mit'), edit(a, 'Zweite'));
    expect(res.status).toBe(409);
    expect(res.body.conflicts).toEqual([`person/${a.id}`]);
    const names = (await plan(id)).doc.people.map((p) => p.name);
    expect(names).toContain('Erste');
    expect(names).not.toContain('Mit');
  });

  it('lassen sich gefahrlos wiederholen', async () => {
    const id = await create('Delta', 'empty');
    const add: Change = { kind: 'person', id: 'p1', base: 0, data: { id: 'p1', name: 'Eva', role: '' } };
    const one = await change(id, add);
    const two = await change(id, add);
    expect(two.status).toBe(200);
    expect(two.body).toEqual(one.body);
    const remove: Change = { kind: 'person', id: 'p1', base: one.body.seq, data: null };
    expect((await change(id, remove)).status).toBe(200);
    expect((await change(id, remove)).status).toBe(200);
  });

  it('gleichzeitig: genau eine gewinnt', async () => {
    const id = await create('Epsilon', 'empty');
    const add = (name: string): Change => ({ kind: 'person', id: 'p1', base: 0, data: { id: 'p1', name, role: '' } });
    const res = await Promise.all(['A', 'B', 'C', 'D'].map((n) => change(id, add(n))));
    expect(res.map((r) => r.status).sort()).toEqual([200, 409, 409, 409]);
  });

  it('die den Plan beschädigen, werden abgelehnt', async () => {
    const id = await create('Zeta');
    const { doc, revs } = await plan(id);
    const rack = doc.items.find((i) => i.rack)!;
    const gone = await change(id, { kind: 'item', id: rack.id, base: revs[`item/${rack.id}`]!, data: null });
    expect(gone.status).toBe(422);
    expect(gone.body.message).toContain('Der Standort fehlt');
    const bad = await change(id, { kind: 'cable', id: 'c', base: 0, data: { id: 'c', a: 'x:1', b: 'y:1', color: '#fff', type: 'Cat7' } });
    expect(bad.status).toBe(422);
    const firm = await change(id, { kind: 'settings', id: 'main', base: revs['settings/main']!, data: null });
    expect(firm.status).toBe(422);
  });

  it('am Firmennamen ändern auch die Kundenliste', async () => {
    const id = await create('Eta', 'empty');
    const { doc, revs } = await plan(id);
    await change(id, { kind: 'settings', id: 'main', base: revs['settings/main']!, data: { company: 'Eta GmbH', floor: doc.floor, trunkY: doc.trunkY } });
    expect((await call('GET', '/state')).body.tenants).toContainEqual({ id, name: 'Eta GmbH', ai: 'off', role: 'edit' });
  });
});

describe('Trennung der Kunden', () => {
  it('verhindert die Datenbank selbst jeden Zugriff auf andere Kunden', async () => {
    const a = await create('Trennung A');
    const b = await create('Trennung B');
    await db.tenant(a, async (q) => {
      for (const table of ['entities', 'changes'])
        expect(await q(`select distinct tenant_id from ${table}`)).toEqual([{ tenant_id: a }]);
      expect(await q('select id from tenants')).toEqual([{ id: a }]);
      expect(await q('update entities set rev = 99 where tenant_id = $1 returning id', [b])).toEqual([]);
      expect(await q('delete from entities where tenant_id = $1 returning id', [b])).toEqual([]);
    });
    await expect(db.tenant(a, (q) => q("insert into entities (tenant_id, kind, id, rev, data) values ($1, 'person', 'x', 1, '{}')", [b]))).rejects.toThrow(/row-level security/);
    await expect(db.tenant(a, (q) => q('select * from users'))).rejects.toThrow(/permission denied/);
  });
  it('gleiche Kennungen stören sich nicht', async () => {
    const [a, b] = [await create('Gleich A', 'empty'), await create('Gleich B', 'empty')];
    await change(a!, { kind: 'person', id: 'p1', base: 0, data: { id: 'p1', name: 'Nur A', role: '' } });
    expect((await plan(b!)).doc.people).toEqual([]);
  });
  it('unbekannte Kunden gibt es nicht', async () => {
    const none = '00000000-0000-4000-8000-000000000000';
    for (const path of ['plan', 'log', 'version']) expect((await call('GET', `/tenants/${none}/${path}`)).status).toBe(404);
  });
});

describe('Schutz', () => {
  it('das Protokoll lässt sich nicht ändern oder löschen', async () => {
    const id = await create('Protokoll', 'empty');
    await expect(db.tenant(id, (q) => q("update changes set actor_name = 'X'"))).rejects.toThrow(/permission denied/);
    await expect(db.tenant(id, (q) => q('delete from changes'))).rejects.toThrow(/permission denied/);
  });
  it('fremde Websites werden abgewiesen', async () => {
    expect((await call('GET', '/state', undefined, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await call('GET', '/state', undefined, { origin: 'http://localhost:5180' })).status).toBe(200);
  });
});
