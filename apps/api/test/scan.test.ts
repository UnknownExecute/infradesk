import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { Db } from '../src/db';
import { openTestDb } from './database';
import { parseNeighbours, realNetwork, type Network } from '../src/network';

/** Nachgebautes Netz: Adresse, MAC, Ping, offene Ports */
const lan: Record<string, { mac?: string; ping?: boolean; open?: number[] }> = {
  '10.0.1.11': { mac: 'aa:bb:cc:00:00:01', ping: true, open: [22, 443] },
  '10.0.1.50': { mac: 'aa:bb:cc:00:00:02', open: [9100] },
  '10.0.1.60': { open: [3389] },
};
const fake: Network = {
  resolve: async (host) => host,
  ping: async (ip) => !!lan[ip]?.ping,
  port: async (ip, port) => (lan[ip]?.open?.includes(port) ? 'open' : 'silent'),
  neighbours: async () => new Map(Object.entries(lan).flatMap(([ip, h]) => (h.mac ? [[ip, h.mac] as const] : []))),
  name: async (ip) => (ip === '10.0.1.50' ? 'drucker.lan' : undefined),
};

let db: Db;
let app: INestApplication;
let base: string;
let id: string;
const call = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: (await res.json()) as any };
};
const scan = async (network = '10.0.1.0/24') => {
  const res = await call('POST', `/tenants/${id}/scan`, { network });
  expect(res.status).toBe(201);
  await expect.poll(async () => (await call('GET', `/tenants/${id}/scan`)).body.running).toBeUndefined();
  return (await call('GET', `/tenants/${id}/scan`)).body;
};

beforeAll(async () => {
  db = await openTestDb();
  app = await createApp(db, undefined, fake);
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api`;
  await call('PUT', '/me', { name: 'Dominik' });
  id = (await call('POST', '/tenants', { name: 'Scan', template: 'demo' })).body.id;
});
afterAll(async () => {
  await app.close();
  await db.close();
});

describe('Netzwerkscan', () => {
  it('findet Geräte über Ping, Ports und MAC-Adresse', async () => {
    const { hosts, last } = await scan();
    expect(last).toMatchObject({ network: '10.0.1.0/24', error: null });
    expect(hosts.map((h: any) => [h.ip, h.ports]).sort()).toEqual([['10.0.1.11', [22, 443]], ['10.0.1.50', [9100]], ['10.0.1.60', [3389]]]);
    expect(hosts.find((h: any) => h.ip === '10.0.1.50')).toMatchObject({ name: 'drucker.lan', mac: 'aa:bb:cc:00:00:02', ignored: false });
  });

  it('erkennt ein Gerät mit neuer Adresse wieder und behält „ignoriert“', async () => {
    await call('POST', `/tenants/${id}/scan/ignore`, { key: 'aa:bb:cc:00:00:02', ignored: true });
    lan['10.0.1.51'] = lan['10.0.1.50']!;
    delete lan['10.0.1.50'];
    const { hosts } = await scan();
    expect(hosts).toHaveLength(3);
    expect(hosts.find((h: any) => h.mac === 'aa:bb:cc:00:00:02')).toMatchObject({ ip: '10.0.1.51', ignored: true, current: true });
  });

  it('ändert den Plan nicht und bleibt beim eigenen Kunden', async () => {
    expect((await call('GET', `/tenants/${id}/version`)).body.seq).toBe(1);
    const other = (await call('POST', '/tenants', { name: 'Scan 2', template: 'empty' })).body.id;
    expect((await call('GET', `/tenants/${other}/scan`)).body.hosts).toEqual([]);
  });

  it('lehnt öffentliche und riesige Netze ab', async () => {
    for (const network of ['8.8.8.0/24', '10.0.0.0/8', '10.0.0.0/24; rm -rf /']) expect((await call('POST', `/tenants/${id}/scan`, { network })).status, network).toBe(422);
  });

  it('prüft, ob Dienste antworten', async () => {
    lan['10.0.40.31'] = { open: [5432] };
    const { doc } = (await call('GET', `/tenants/${id}/plan`)).body;
    const by = (name: string) => doc.services.find((s: any) => s.name === name).id;
    const { body } = await call('POST', `/tenants/${id}/services/check`);
    expect(body[by('PostgreSQL')]).toBe(true);
    expect(body[by('Warenwirtschaft')]).toBe(false);
  });
});

describe('Echtes Netz', () => {
  it('unterscheidet offene und geschlossene Ports', async () => {
    const server = createServer().listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const { port } = server.address() as AddressInfo;
    expect(await realNetwork.port('127.0.0.1', port)).toBe('open');
    await new Promise((r) => server.close(r));
    expect(await realNetwork.port('127.0.0.1', port)).toBe('closed');
  });

  it('liest die Nachbarn von Windows, Linux und macOS', () => {
    const windows = 'Schnittstelle: 192.168.1.20 --- 0x7\r\n  Internetadresse       Physische Adresse     Typ\r\n  192.168.1.1           00-1a-2b-3c-4d-5e     dynamisch\r\n  192.168.1.255         ff-ff-ff-ff-ff-ff     statisch\r\n  224.0.0.22            01-00-5e-00-00-16     statisch\r\n';
    expect([...parseNeighbours(windows)]).toEqual([['192.168.1.1', '00:1a:2b:3c:4d:5e']]);
    const linux = 'IP address       HW type     Flags       HW address            Mask     Device\n192.168.1.1      0x1         0x2         00:1a:2b:3c:4d:5e     *        eth0\n192.168.1.9      0x1         0x0         00:00:00:00:00:00     *        eth0\n';
    expect([...parseNeighbours(linux)]).toEqual([['192.168.1.1', '00:1a:2b:3c:4d:5e']]);
    expect([...parseNeighbours('? (192.168.1.1) at 0:1a:2b:3c:4d:5e on en0 ifscope [ethernet]')]).toEqual([['192.168.1.1', '00:1a:2b:3c:4d:5e']]);
  });
});
