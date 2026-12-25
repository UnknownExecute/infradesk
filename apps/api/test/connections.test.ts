import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { parseAddress } from '../src/connections.service';
import { Db } from '../src/db';
import { mayConnect, realNetwork, type Network } from '../src/network';
import { Vault } from '../src/vault';
import { openTestDb } from './database';

/** Nachgebaute Geräte, je eines pro Art. Antworten wie in den Beschreibungen der Hersteller. */
type Reply = unknown | ((body: any) => unknown);
const SECRET = 'geheim-0815';
const pve = (data: unknown) => ({ data });
const devices: Record<string, { header: string; routes: Record<string, Reply> }> = {
  proxmox: {
    header: `PVEAPIToken=infradesk@pve!lesen=${SECRET}`,
    routes: {
      '/api2/json/cluster/resources': pve([
        { type: 'node', node: 'pve1', status: 'online' },
        { type: 'node', node: 'pve2', status: 'offline' },
        { type: 'storage', node: 'pve1', storage: 'local' },
        { type: 'qemu', vmid: 100, name: 'web', node: 'pve1', status: 'running', template: 0 },
        { type: 'qemu', vmid: 101, name: 'ohne-agent', node: 'pve1', status: 'running', template: 0 },
        { type: 'qemu', vmid: 900, name: 'vorlage', node: 'pve1', status: 'stopped', template: 1 },
        { type: 'lxc', vmid: 200, name: 'dns', node: 'pve1', status: 'running' },
      ]),
      '/api2/json/cluster/status': pve([{ type: 'cluster', name: 'c' }, { type: 'node', name: 'pve1', ip: '10.0.40.11' }, { type: 'node', name: 'pve2', ip: '10.0.40.12' }]),
      '/api2/json/nodes/pve1/status': pve({ pveversion: 'pve-manager/9.1.4/5ac30304265fbd8e' }),
      '/api2/json/nodes/pve1/qemu/100/config': pve({ agent: '1', net0: 'virtio=BC:24:11:00:00:01,bridge=vmbr0', memory: 2048 }),
      '/api2/json/nodes/pve1/qemu/100/agent/get-osinfo': pve({ result: { id: 'debian', 'version-id': '13' } }),
      '/api2/json/nodes/pve1/qemu/100/agent/network-get-interfaces': pve({
        result: [
          { name: 'lo', 'hardware-address': '00:00:00:00:00:00', 'ip-addresses': [{ 'ip-address': '127.0.0.1', 'ip-address-type': 'ipv4' }] },
          { name: 'docker0', 'hardware-address': '02:42:00:00:00:01', 'ip-addresses': [{ 'ip-address': '172.17.0.1', 'ip-address-type': 'ipv4' }] },
          { name: 'eth0', 'hardware-address': 'bc:24:11:00:00:01', 'ip-addresses': [{ 'ip-address': 'fe80::1', 'ip-address-type': 'ipv6' }, { 'ip-address': '10.0.40.50', 'ip-address-type': 'ipv4' }] },
        ],
      }),
      '/api2/json/nodes/pve1/qemu/101/config': pve({ net0: 'virtio=BC:24:11:00:00:02,bridge=vmbr0' }),
      '/api2/json/nodes/pve1/lxc/200/config': pve({ ostype: 'debian', net0: 'name=eth0,bridge=vmbr0,hwaddr=BC:24:11:00:00:03,ip=dhcp' }),
      '/api2/json/nodes/pve1/lxc/200/interfaces': pve([{ name: 'eth0', hwaddr: 'bc:24:11:00:00:03', inet: '10.0.40.53/24' }]),
    },
  },
  opnsense: {
    header: `Basic ${Buffer.from(`key:${SECRET}`).toString('base64')}`,
    routes: {
      // Ältere Schreibweise ohne Unterstrich
      '/api/diagnostics/system/systemInformation': { name: 'fw.firma.lan', versions: ['OPNsense 25.1.12-amd64', 'FreeBSD 14.2'] },
      '/api/ipsec/sessions/searchPhase1': { rows: [{ name: 'abc', phase1desc: 'Graz', connected: true, 'remote-host': '198.51.100.20' }, { name: 'def', phase1desc: '', connected: false }] },
      '/api/wireguard/service/show': { rows: [{ type: 'interface', name: 'wg0' }, { type: 'peer', name: 'Salzburg', endpoint: '203.0.113.9:51820', 'latest-handshake': Math.floor(Date.now() / 1000) - 20 }, { type: 'peer', name: 'Laptop', endpoint: '(none)', 'latest-handshake': 0 }] },
    },
  },
  fortigate: {
    header: `Bearer ${SECRET}`,
    routes: {
      '/api/v2/monitor/system/status': { results: { model_name: 'FortiGate', model_number: '71F', hostname: 'FGT-Zentrale' }, serial: 'FGT71F000', version: 'v7.4.8', build: 2795 },
      '/api/v2/monitor/vpn/ipsec': {
        results: [
          { name: 'graz', rgwy: '198.51.100.20', proxyid: [{ p2name: 'graz', status: 'up' }] },
          { name: 'wien', rgwy: '198.51.100.30', proxyid: [{ p2name: 'wien', status: 'down' }] },
          { name: 'einwahl', type: '', proxyid: [] },
          { name: 'einwahl_0', parent: 'einwahl', type: 'dialup', proxyid: [{ status: 'up' }] },
        ],
      },
    },
  },
  omada: {
    header: 'AccessToken=AT-1',
    routes: {
      '/api/info': { errorCode: 0, result: { controllerVer: '5.14.26.1', omadacId: 'abc123' } },
      '/openapi/authorize/token?grant_type=client_credentials': (b: any) =>
        b.client_id === 'id' && b.client_secret === SECRET && b.omadacId === 'abc123' ? { errorCode: 0, result: { accessToken: 'AT-1' } } : { errorCode: -44106, msg: 'The client id or client secret is invalid' },
      '/openapi/v1/abc123/sites?page=1&pageSize=100': { errorCode: 0, result: { totalRows: 2, data: [{ siteId: 's1', name: 'Firma A' }, { siteId: 's2', name: 'Firma B' }] } },
      '/openapi/v1/abc123/sites/s1/devices?page=1&pageSize=100': {
        errorCode: 0,
        result: { totalRows: 3, data: [
          { mac: 'AA-BB-CC-00-00-01', name: 'SW-1', type: 'switch', model: 'SG3428', ip: '10.0.1.11', sn: 'SN1', firmwareVersion: '2.0.5', status: 1 },
          { mac: 'AA-BB-CC-00-00-02', name: 'AP-1', type: 'ap', model: 'EAP670', ip: '10.0.1.21', status: 0 },
          { mac: 'AA-BB-CC-00-00-09', name: 'OLT', type: 'olt', status: 1 },
        ] },
      },
    },
  },
};

const servers: Server[] = [];
const ports: Record<string, number> = {};
const seen: string[] = [];
let certs: { key: Buffer; cert: Buffer }[];
const fake: Network = { ...realNetwork, resolve: async () => '127.0.0.1' };

let db: Db;
let app: INestApplication;
let base: string;
let id: string;
const call = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: (await res.json()) as any };
};
const path = (rest = '') => `/tenants/${id}/connections${rest}`;
const USER: Record<string, string> = { proxmox: 'infradesk@pve!lesen', opnsense: 'key', fortigate: '', omada: 'id' };
const connect = async (kind: string, secret = SECRET) => {
  const address = `10.9.9.9:${ports[kind]}`;
  const { body } = await call('POST', path('/check'), { kind, address });
  expect(body).toMatchObject({ host: '10.9.9.9', port: ports[kind], trusted: false });
  return (await call('POST', path(), { kind, address, user: USER[kind], secret, fingerprint: body.fingerprint })).body;
};

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'infradesk-cert-'));
  certs = ['a', 'b'].map((n) => {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, `${n}.key`), '-out', join(dir, `${n}.crt`), '-subj', '/CN=geraet', '-days', '2'], { stdio: 'ignore' });
    return { key: readFileSync(join(dir, `${n}.key`)), cert: readFileSync(join(dir, `${n}.crt`)) };
  });
  for (const [kind, { header, routes }] of Object.entries(devices)) {
    const server = createServer(certs[0]!, (req, res) => {
      let text = '';
      req.on('data', (d) => (text += d));
      req.on('end', () => {
        seen.push(`${kind} ${req.method} ${req.url}`);
        const open = req.url === '/api/info' || req.url!.startsWith('/openapi/authorize');
        const reply = routes[req.url!];
        res.statusCode = !open && req.headers.authorization !== header ? 401 : reply === undefined ? 404 : 200;
        res.end(JSON.stringify(res.statusCode === 200 ? (typeof reply === 'function' ? reply(JSON.parse(text)) : reply) : {}));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    ports[kind] = (server.address() as AddressInfo).port;
    servers.push(server);
  }
  db = await openTestDb();
  app = await createApp(db, undefined, fake);
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api`;
  await call('PUT', '/me', { name: 'Dominik' });
  id = (await call('POST', '/tenants', { name: 'Anbindung', template: 'demo' })).body.id;
});
afterAll(async () => {
  await app.close();
  await db.close();
  for (const s of servers) s.close();
});

describe('Anbindungen', () => {
  it('Proxmox: Server, VMs und Container mit Adresse und Betriebssystem', async () => {
    const { found, error } = await connect('proxmox');
    expect(error).toBeNull();
    expect(found.machines).toEqual([
      {
        key: 'pve1', category: 'server', name: 'pve1', ip: '10.0.40.11', online: true, system: { name: 'Proxmox VE', product: 'proxmox-ve', version: '9.1.4' },
        services: [
          { kind: 'container', name: 'dns', running: true, product: 'debian', ip: '10.0.40.53' },
          { kind: 'vm', name: 'ohne-agent', running: true },
          { kind: 'vm', name: 'web', running: true, product: 'debian', version: '13', ip: '10.0.40.50' },
        ],
      },
      { key: 'pve2', category: 'server', name: 'pve2', ip: '10.0.40.12', online: false, services: [], system: { name: 'Proxmox VE', product: 'proxmox-ve' } },
    ]);
    expect(found.notes).toEqual([expect.stringContaining('Eine laufende VM')]);
  });

  it('OPNsense: Version und Tunnel, auch in der alten Schreibweise', async () => {
    const { found } = await connect('opnsense');
    expect(found.machines[0]).toMatchObject({ name: 'fw.firma.lan', category: 'firewall', ip: '10.9.9.9', system: { product: 'opnsense', version: '25.1.12' } });
    expect(found.tunnels).toEqual([
      { machine: 'fw.firma.lan', name: 'Graz', type: 'ipsec', up: true, remote: '198.51.100.20' },
      { machine: 'fw.firma.lan', name: 'def', type: 'ipsec', up: false },
      { machine: 'fw.firma.lan', name: 'Salzburg', type: 'wireguard', up: true, remote: '203.0.113.9' },
      { machine: 'fw.firma.lan', name: 'Laptop', type: 'wireguard' },
    ]);
  });

  it('FortiGate: Version, Seriennummer und Tunnel ohne Einwahl', async () => {
    const { found } = await connect('fortigate');
    expect(found.machines[0]).toMatchObject({ name: 'FGT-Zentrale', model: 'FortiGate 71F', serial: 'FGT71F000', system: { product: 'fortios', version: '7.4.8' } });
    expect(found.tunnels.map((t: any) => [t.name, t.up])).toEqual([['graz', true], ['wien', false]]);
  });

  it('Omada: fragt bei mehreren Standorten nach, statt fremde Geräte zu holen', async () => {
    const first = await connect('omada');
    expect(first).toMatchObject({ choices: ['Firma A', 'Firma B'], found: null });
    expect(seen.some((s) => s.includes('/devices'))).toBe(false);
    const { body } = await call('PUT', path(`/${first.id}/sites`), { sites: ['Firma A'] });
    expect(body).toMatchObject({ choices: null, error: null, sites: ['Firma A'] });
    expect(body.found.machines).toEqual([
      { key: 'AA-BB-CC-00-00-01', category: 'switch', name: 'SW-1', model: 'SG3428', ip: '10.0.1.11', mac: 'aa:bb:cc:00:00:01', serial: 'SN1', firmware: '2.0.5', services: [], online: true },
      { key: 'AA-BB-CC-00-00-02', category: 'ap', name: 'AP-1', model: 'EAP670', ip: '10.0.1.21', mac: 'aa:bb:cc:00:00:02', services: [], online: false },
    ]);
    expect(body.found.notes).toEqual(['Omada Controller 5.14.26.1']);
    expect(seen.some((s) => s.includes('/s2/'))).toBe(false);
  });

  it('ändert nichts an den Geräten', () => {
    expect(seen.filter((s) => !s.includes(' GET ')).every((s) => s.startsWith('omada POST /openapi/authorize/token'))).toBe(true);
  });

  it('gibt den Zugang nie heraus und speichert ihn verschlüsselt', async () => {
    const { body } = await call('GET', path());
    expect(body.connections).toHaveLength(4);
    expect(JSON.stringify(body)).not.toMatch(/geheim|access|fingerprint/);
    const rows = await db.system((q) => q('select * from connections'));
    expect(JSON.stringify(rows)).not.toContain('geheim');
  });

  it('andere Kunden sehen die Anbindungen nicht', async () => {
    const other = (await call('POST', '/tenants', { name: 'Anderer', template: 'empty' })).body.id;
    const [mine] = (await call('GET', path())).body.connections;
    expect((await call('GET', `/tenants/${other}/connections`)).body.connections).toEqual([]);
    expect((await call('POST', `/tenants/${other}/connections/${mine.id}/fetch`)).status).toBe(404);
    expect((await call('DELETE', `/tenants/${other}/connections/${mine.id}`)).status).toBe(404);
  });

  it('meldet einen falschen Zugang und behält den letzten Stand', async () => {
    const bad = await connect('fortigate', 'falsch');
    expect(bad).toMatchObject({ found: null, error: expect.stringContaining('lehnt den Zugang ab') });
    await call('DELETE', path(`/${bad.id}`));
    const good = (await call('GET', path())).body.connections.find((c: any) => c.kind === 'fortigate');
    devices.fortigate!.routes['/api/v2/monitor/system/status'] = 'kaputt';
    const after = (await call('POST', path(`/${good.id}/fetch`))).body;
    expect(after.error).toContain('anders als erwartet');
    expect(after.found.machines).toHaveLength(1);
    expect(after.fetchedAt).toBe(good.fetchedAt);
  });

  it('schickt den Zugang nicht an ein Gerät mit anderem Zertifikat', async () => {
    const c = (await call('GET', path())).body.connections.find((x: any) => x.kind === 'proxmox');
    const server = servers[0]!;
    server.setSecureContext(certs[1]!);
    const before = seen.length;
    expect((await call('POST', path(`/${c.id}/fetch`))).body.error).toContain('Zertifikat');
    expect((await call('POST', path(), { kind: 'proxmox', address: `10.9.9.9:${ports.proxmox}`, user: 'x', secret: 'y' })).body.error).toContain('Zertifikat');
    expect(seen.length).toBe(before);
  });

  it('verbindet sich nicht mit dem eigenen Computer', async () => {
    for (const ip of ['127.0.0.1', '0.0.0.0', '169.254.169.254', '224.0.0.1', '::1', '::', '::ffff:127.0.0.1', 'fe80::1']) expect([ip, mayConnect(ip)]).toEqual([ip, false]);
    for (const ip of ['10.0.0.1', '192.168.1.1', '203.0.113.5', '2001:db8::1']) expect([ip, mayConnect(ip)]).toEqual([ip, true]);
    await expect(realNetwork.resolve('localhost')).rejects.toThrow('keinem Gerät');
  });

  it('versteht Adressen, wie man sie kopiert', () => {
    expect(parseAddress('proxmox', '10.0.1.5')).toEqual({ host: '10.0.1.5', port: 8006 });
    expect(parseAddress('proxmox', 'https://pve.firma.at:8006/#v1:0')).toEqual({ host: 'pve.firma.at', port: 8006 });
    expect(parseAddress('omada', '10.0.1.5:443')).toEqual({ host: '10.0.1.5', port: 443 });
    expect(parseAddress('opnsense', 'fw:4443')).toEqual({ host: 'fw', port: 4443 });
    for (const bad of ['http://10.0.1.5', 'https://a:b@fw', '', 'zwei worte']) expect(() => parseAddress('opnsense', bad)).toThrow('Gib die Adresse so an');
  });

  it('ein Zugang lässt sich nur mit Schlüssel und am eigenen Platz lesen', () => {
    const vault = Vault.random();
    const sealed = vault.seal('x', 'kunde 1');
    expect([vault.open(sealed, 'kunde 1'), vault.open(sealed, 'kunde 2'), Vault.random().open(sealed, 'kunde 1')]).toEqual(['x', undefined, undefined]);
    expect(() => Vault.from('kurz')).toThrow('32 Zeichen');
    expect(Vault.from('').ready).toBe(false);
  });
});
