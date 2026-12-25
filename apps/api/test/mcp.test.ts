import { spawn } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import type { INestApplication } from '@nestjs/common';
import { emptyDoc, type Doc } from '@infradesk/model';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { Db } from '../src/db';
import { openTestDb } from './database';

process.env.EOL_URL = 'http://127.0.0.1:9';
let db: Db;
let app: INestApplication;
let origin: string;
let ai: Client;
let muster: string;

const api = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(`${origin}/api${path}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: (await res.json()) as any };
};
const create = async (name: string, access: string) => {
  const { id } = (await api('POST', '/tenants', { name, template: 'demo' })).body;
  await api('PUT', `/tenants/${id}/ai`, { ai: access });
  return id as string;
};
const doc = async (id: string) => (await api('GET', `/tenants/${id}/plan`)).body.doc as Doc;
/** Ruft ein Werkzeug auf und liefert Text oder JSON */
const use = async (name: string, args: Record<string, unknown> = {}) => {
  const res = await ai.callTool({ name, arguments: args });
  const { text } = (res.content as { text: string }[])[0]!;
  if (res.isError) return { error: text };
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

beforeAll(async () => {
  db = await openTestDb();
  app = await createApp(db);
  await app.listen(0, '127.0.0.1');
  origin = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  await api('PUT', '/me', { name: 'Dominik' });
  muster = await create('MCP Muster', 'propose');
  ai = new Client({ name: 'test', version: '1' });
  await ai.connect(new StreamableHTTPClientTransport(new URL(`${origin}/mcp`)));
});
afterAll(async () => {
  await ai.close();
  await app.close();
  await db.close();
});

describe('Zugriff der KI', () => {
  it('sieht nur freigegebene Kunden', async () => {
    await create('MCP Geheim', 'off');
    expect((await use('list_customers')).map((c: { name: string }) => c.name)).toEqual(['MCP Muster']);
    for (const name of ['get_plan', 'list_maintenance']) expect((await use(name, { customer: 'MCP Geheim' })).error).toContain('Kein freigegebener Kunde');
    expect((await use('propose_changes', { customer: 'MCP Geheim', title: 'x', operations: [{ op: 'add_person', name: 'Eva' }] })).error).toContain('Kein freigegebener Kunde');
  });

  it('ist für fremde Webseiten gesperrt', async () => {
    const res = await fetch(`${origin}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{}' });
    expect(res.status).toBe(403);
  });

  it('liest Plan, Gerät, Kabelweg und Ausfall', async () => {
    const plan = await use('get_plan', { customer: 'mcp muster' });
    expect(plan.rooms.length).toBeGreaterThan(0);
    expect((await use('search', { customer: 'MCP Muster', query: 'sw-01' })).devices[0].name).toBe('SW-01');
    const device = await use('get_device', { customer: 'MCP Muster', device: 'SW-01' });
    expect(device.ports.some((p: { ends_at?: string }) => p.ends_at)).toBe(true);
    expect((await use('trace_cable', { customer: 'MCP Muster', device: 'PC-01' })).length).toBeGreaterThan(3);
    expect((await use('simulate_outage', { customer: 'MCP Muster', device: 'SW-01' })).offline_people).toContain('Anna Berger');
    expect((await use('simulate_outage', { customer: 'MCP Muster', device: 'SRV-01' })).services_down).toContain('Warenwirtschaft');
    const sites = await use('list_sites', { customer: 'MCP Muster' });
    expect(sites.tunnels[0]).toMatchObject({ type: 'ipsec', from: { site: 'Zentrale Linz', device: 'RT-01' }, to: { site: 'Filiale Graz', device: 'FW-GRZ' } });
    expect((await use('simulate_outage', { customer: 'MCP Muster', device: 'RT-01' })).sites_cut_off).toEqual(['Filiale Graz', 'Lager Salzburg']);
    expect((await use('simulate_outage', { customer: 'MCP Muster', tunnel: 'tu-1' })).sites_cut_off).toEqual(['Filiale Graz']);
    expect((await use('simulate_outage', { customer: 'MCP Muster' })).error).toContain('genau eines');
    expect(JSON.stringify(await use('list_services', { customer: 'MCP Muster' }))).toContain('PostgreSQL');
    expect((await use('get_device', { customer: 'MCP Muster', device: 'SW-99' })).error).toContain('gibt es nicht');
  });
});

describe('Vorschläge', () => {
  const add = (name: string) => ({ op: 'add_person', name });

  it('ändern den Plan erst nach der Freigabe', async () => {
    const before = await doc(muster);
    const made = await use('propose_changes', { customer: 'MCP Muster', title: 'Neue Kollegin', reason: 'Beginnt im Jänner', operations: [add('Eva Neu')] });
    expect(made.steps).toEqual(['Person Eva Neu angelegt']);
    expect(await doc(muster)).toEqual(before);

    const [open] = (await api('GET', `/tenants/${muster}/proposals`)).body;
    expect(open).toMatchObject({ id: made.proposal_id, title: 'Neue Kollegin', rev: 1 });
    expect((await api('GET', `/tenants/${muster}/version`)).body.proposals).toBe(`${open.id}:1`);
    expect((await api('POST', `/tenants/${muster}/proposals/${open.id}/accept`, { rev: 1 })).status).toBe(200);
    expect((await doc(muster)).people.map((p) => p.name)).toContain('Eva Neu');
    expect((await api('GET', `/tenants/${muster}/log`)).body[0]).toMatchObject({ actor: 'Dominik', source: 'ai-approved' });
    expect((await use('get_proposal', { customer: 'MCP Muster', proposal_id: open.id })).status).toBe('accepted');
    expect((await api('POST', `/tenants/${muster}/proposals/${open.id}/accept`, { rev: 1 })).status).toBe(409);
  });

  it('lassen sich ergänzen, aber nicht ungesehen freigeben', async () => {
    const { proposal_id: id } = await use('propose_changes', { customer: 'MCP Muster', title: 'Zwei Leute', operations: [add('Uwe Eins')] });
    await use('propose_changes', { customer: 'MCP Muster', title: 'Zwei Leute', operations: [{ op: 'update_person', person: 'Uwe Eins', role: 'Technik' }], proposal_id: id });
    expect((await api('POST', `/tenants/${muster}/proposals/${id}/accept`, { rev: 1 })).status).toBe(409);
    expect((await api('POST', `/tenants/${muster}/proposals/${id}/accept`, { rev: 2 })).status).toBe(200);
    expect((await doc(muster)).people.find((p) => p.name === 'Uwe Eins')?.role).toBe('Technik');
  });

  it('überschreiben keine neueren Änderungen', async () => {
    const { proposal_id: id } = await use('propose_changes', { customer: 'MCP Muster', title: 'IP', operations: [{ op: 'update_device', device: 'SW-01', ip: '10.9.9.9' }] });
    const plan = (await api('GET', `/tenants/${muster}/plan`)).body;
    const sw = plan.doc.devices.find((d: { name: string }) => d.name === 'SW-01');
    await api('POST', `/tenants/${muster}/changes`, { changes: [{ kind: 'device', id: sw.id, base: plan.revs[`device/${sw.id}`], data: { ...sw, ip: '10.1.1.1' } }] });
    expect((await api('POST', `/tenants/${muster}/proposals/${id}/accept`, { rev: 1 })).status).toBe(409);
    expect((await doc(muster)).devices.find((d) => d.id === sw.id)?.ip).toBe('10.1.1.1');
    expect((await api('POST', `/tenants/${muster}/proposals/${id}/reject`)).status).toBe(200);
    expect((await api('GET', `/tenants/${muster}/proposals`)).body).toEqual([]);
  });

  it('gehören genau einem Kunden', async () => {
    const other = await create('MCP Andere', 'propose');
    const { proposal_id: id } = await use('propose_changes', { customer: 'MCP Muster', title: 'x', operations: [add('Nur Muster')] });
    expect((await api('POST', `/tenants/${other}/proposals/${id}/accept`, { rev: 1 })).status).toBe(404);
    expect((await use('get_proposal', { customer: 'MCP Andere', proposal_id: id })).error).toBeTruthy();
    expect(await use('withdraw_proposal', { customer: 'MCP Muster', proposal_id: id })).toBe('Zurückgezogen.');
  });

  it('speichern nichts, wenn eine Anweisung scheitert', async () => {
    const res = await use('propose_changes', { customer: 'MCP Muster', title: 'x', operations: [add('Halb'), { op: 'remove', kind: 'device', target: 'gibt es nicht' }] });
    expect(res.error).toContain('Anweisung 2');
    expect((await api('GET', `/tenants/${muster}/proposals`)).body).toEqual([]);
  });

  it('bauen eine ganze Firma aus einem leeren Plan', async () => {
    const { id } = (await api('POST', '/tenants', { name: 'MCP Leer', template: 'empty' })).body;
    await api('PUT', `/tenants/${id}/ai`, { ai: 'propose' });
    expect((await doc(id)).rooms).toEqual(emptyDoc().rooms);
    const made = await use('propose_changes', {
      customer: 'MCP Leer', title: 'Büro',
      operations: [
        { op: 'add_room', name: 'Büro', x: 0, y: 0, w: 600, h: 500 },
        { op: 'add_item', kind: 'rack', name: 'Schrank', room: 'Büro', units: 12 },
        { op: 'add_device', type: 'switch-24', name: 'SW-01', at: 'Schrank' },
        { op: 'add_device', type: 'router', name: 'RT-01', at: 'Schrank' },
        { op: 'connect', from: { device: 'SW-01', port: '1' }, to: { device: 'RT-01', port: 'LAN 1' } },
      ],
    });
    expect(made.error).toBeUndefined();
    expect((await api('POST', `/tenants/${id}/proposals/${made.proposal_id}/accept`, { rev: 1 })).status).toBe(200);
    expect((await doc(id)).cables).toHaveLength(1);
  });
});

describe('Wartung', () => {
  it('trägt die KI nur mit Erlaubnis ein', async () => {
    const entry = { customer: 'MCP Muster', target: 'SW-01', note: 'Lüfter gereinigt' };
    expect((await use('log_maintenance', entry)).error).toContain('nicht erlaubt');
    await api('PUT', `/tenants/${muster}/ai`, { ai: 'log' });
    expect(await use('log_maintenance', entry)).toContain('SW-01');
    const now = await doc(muster);
    const sw = now.devices.find((d) => d.name === 'SW-01')!;
    expect(now.history[sw.id]![0]).toMatchObject({ text: 'Lüfter gereinigt', by: 'Dominik (KI)' });
    expect((await api('GET', `/tenants/${muster}/log`)).body[0]).toMatchObject({ actor: 'Dominik', source: 'ai' });
  });
});

describe('Brücke für Claude Desktop', () => {
  const script = fileURLToPath(new URL('../mcp-stdio.mjs', import.meta.url));
  const talk = (url: string, ...messages: object[]) =>
    new Promise<any[]>((resolve, reject) => {
      const child = spawn(process.execPath, [script, url]);
      const got: any[] = [];
      const next = () => (messages.length ? child.stdin.write(`${JSON.stringify(messages.shift())}\n`) : child.stdin.end());
      child.stdout.on('data', (d) => (got.push(...String(d).trim().split('\n').map((l) => JSON.parse(l))), next()));
      child.on('error', reject);
      child.on('close', () => resolve(got));
      next();
    });
  const hello = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } } };

  it('reicht Anfragen weiter', async () => {
    const [init, tools] = await talk(`${origin}/mcp`, hello, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
    expect(init.result.serverInfo.name).toBe('infradesk');
    expect(tools.result.tools.map((t: { name: string }) => t.name)).toContain('propose_changes');
  });

  it('sagt, wenn InfraDesk nicht läuft', async () => {
    const [answer] = await talk('http://127.0.0.1:9/mcp', hello);
    expect(answer).toMatchObject({ id: 1, error: { message: expect.stringContaining('InfraDesk läuft nicht') } });
  });
});
