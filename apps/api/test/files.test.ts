import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { FILE_LIMIT, today, type Change, type Doc, type FileEntry } from '@infradesk/model';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import type { Db } from '../src/db';
import { labelUrl } from '../src/report/labels';
import { openTestDb } from './database';

let db: Db;
let app: INestApplication;
let base: string;
let tenant: string;
let other: string;

/** 1 × 1 Pixel */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

beforeAll(async () => {
  process.env.EOL_URL = 'http://127.0.0.1:9';
  db = await openTestDb();
  app = await createApp(db);
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api`;
  await json('PUT', '/me', { name: 'Tester' });
  tenant = (await json('POST', '/tenants', { name: 'Müller & Söhne', template: 'demo' })).id;
  other = (await json('POST', '/tenants', { name: 'Andere', template: 'demo' })).id;
});
afterAll(async () => {
  await app.close();
  await db.close();
});

const call = (method: string, path: string, body?: unknown, type = 'application/json') =>
  fetch(base + path, { method, headers: { 'content-type': type }, body: body === undefined ? undefined : type === 'application/json' ? JSON.stringify(body) : new Uint8Array(body as Buffer) });
const json = async (...a: Parameters<typeof call>) => (await call(...a)).json() as any;
const upload = (id: string, data: Buffer) => json('POST', `/tenants/${id}/files`, data, 'application/octet-stream') as Promise<Pick<FileEntry, 'id' | 'type' | 'size'>>;
const change = (id: string, ...changes: Change[]) => call('POST', `/tenants/${id}/changes`, { changes });
const entry = (stored: Pick<FileEntry, 'id' | 'type' | 'size'>, more: Partial<FileEntry> = {}): Change => ({
  kind: 'file', id: stored.id, base: 0, data: { ...stored, targetId: 'company', name: 'Bild.png', date: today(), by: 'Tester', ...more },
});
const add = async (data: Buffer, more?: Partial<FileEntry>) => {
  const stored = await upload(tenant, data);
  expect((await change(tenant, entry(stored, more))).status).toBe(200);
  return stored;
};

describe('Fotos und Dokumente', () => {
  it('kommen unverändert zurück', async () => {
    const { id, type, size } = await add(PNG, { name: 'Schrank „hinten“.png' });
    expect({ type, size }).toEqual({ type: 'png', size: PNG.length });
    const res = await call('GET', `/tenants/${tenant}/files/${id}`);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('content-disposition')).toContain("inline; filename=\"Schrank _hinten_.png\"; filename*=UTF-8''Schrank%20%E2%80%9Ehinten%E2%80%9C.png");
    expect(Buffer.from(await res.arrayBuffer())).toEqual(PNG);
    expect((await fetch(`${base}/tenants/${tenant}/files/${id}`, { headers: { 'if-none-match': res.headers.get('etag')! } })).status).toBe(304);
  });
  it('werden am Inhalt erkannt, Unbekanntes wird nur heruntergeladen', async () => {
    const { id, type } = await add(Buffer.from('<script>alert(1)</script>'), { name: 'bild.jpg' });
    expect(type).toBe('other');
    const res = await call('GET', `/tenants/${tenant}/files/${id}`);
    expect(res.headers.get('content-type')).toBe('application/octet-stream');
    expect(res.headers.get('content-disposition')).toMatch(/^attachment/);
  });
  it('sind für andere Kunden nicht erreichbar', async () => {
    const stored = await add(PNG);
    expect((await call('GET', `/tenants/${other}/files/${stored.id}`)).status).toBe(404);
    expect((await change(other, entry(stored))).status).toBe(422);
  });
  it('brauchen einen hochgeladenen Inhalt mit denselben Angaben', async () => {
    const stored = await upload(tenant, PNG);
    // Vor dem Eintrag im Plan ist der Inhalt nicht abrufbar
    expect((await call('GET', `/tenants/${tenant}/files/${stored.id}`)).status).toBe(404);
    expect((await change(tenant, entry({ ...stored, type: 'pdf' }))).status).toBe(422);
    expect((await change(tenant, entry({ ...stored, id: 'erfunden' }))).status).toBe(422);
    expect((await call('POST', `/tenants/${tenant}/files`, {})).status).toBe(400);
    expect((await call('POST', `/tenants/${tenant}/files`, Buffer.alloc(FILE_LIMIT + 1), 'application/octet-stream')).status).toBe(413);
  });
  it('Löschen lässt sich zurücknehmen, nach der Frist ist der Inhalt weg', async () => {
    const [a, b] = [await add(PNG), await add(PNG)];
    const revs = (await json('GET', `/tenants/${tenant}/plan`)).revs;
    const drop = (id: string): Change => ({ kind: 'file', id, base: revs[`file/${id}`], data: null });
    expect((await change(tenant, drop(a.id), drop(b.id))).status).toBe(200);
    expect((await call('GET', `/tenants/${tenant}/files/${a.id}`)).status).toBe(404);
    expect((await change(tenant, entry(a))).status).toBe(200);
    expect((await call('GET', `/tenants/${tenant}/files/${a.id}`)).status).toBe(200);
    await db.tenant(tenant, (q) => q("update files set removed_at = now() - interval '8 days' where removed_at is not null"));
    await upload(tenant, PNG);
    expect((await change(tenant, entry(b))).status).toBe(422);
    expect((await call('GET', `/tenants/${tenant}/files/${a.id}`)).status).toBe(200);
  });
});

describe('PDF', () => {
  const pdf = async (res: Response) => {
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    const text = Buffer.from(await res.arrayBuffer()).toString('latin1');
    expect(text.startsWith('%PDF-')).toBe(true);
    return { pages: text.match(/\/Type \/Page\b/g)?.length ?? 0, images: text.match(/\/Subtype \/Image\b/g)?.length ?? 0 };
  };
  it('Bericht enthält die gewählten Kapitel und Fotos, auch wenn ein Bild beschädigt ist', async () => {
    await add(Buffer.concat([PNG.subarray(0, 8), Buffer.from('kaputt')]));
    const res = await call('GET', `/tenants/${tenant}/report?parts=plans,racks,devices,services,cables,people,sites,maintenance,files`);
    expect(res.headers.get('content-disposition')).toContain(`IT-Dokumentation%20M%C3%BCller%20%26%20S%C3%B6hne%20${today()}.pdf`);
    const all = await pdf(res);
    expect(all.pages).toBeGreaterThan(12);
    expect(all.images).toBeGreaterThan(0);
    // Deckblatt und Verkabelung
    const cables = await pdf(await call('GET', `/tenants/${tenant}/report?parts=cables`));
    expect(cables.pages).toBeLessThan(6);
    expect(cables.images).toBe(0);
    expect((await call('GET', `/tenants/${tenant}/report?parts=quatsch`)).status).toBe(400);
  });
  it('Bericht geht auch mit leerem Plan', async () => {
    const empty = (await json('POST', '/tenants', { name: 'Leer', template: 'empty' })).id;
    await pdf(await call('GET', `/tenants/${empty}/report?parts=plans,racks,devices,services,cables,people,sites,maintenance,files`));
  });
  it('Etiketten füllen die Bögen ab der gewählten Stelle', async () => {
    const { doc } = (await json('GET', `/tenants/${tenant}/plan`)) as { doc: Doc };
    const ids = doc.devices.slice(0, 5).map((d) => d.id);
    const labels = (more: object) => call('POST', `/tenants/${tenant}/labels`, { ids, format: 'a4-8', skip: 0, origin: 'https://infradesk.example.at', ...more });
    expect((await pdf(await labels({}))).pages).toBe(1);
    expect((await pdf(await labels({ skip: 5 }))).pages).toBe(2);
    expect((await pdf(await labels({ format: 'roll-62', skip: 5 }))).pages).toBe(5);
    expect((await labels({ origin: 'javascript:alert(1)' })).status).toBe(400);
    expect(labelUrl('https://infradesk.example.at/', 't', 'd-1')).toBe('https://infradesk.example.at/#ansehen=t/d-1');
  });
});
