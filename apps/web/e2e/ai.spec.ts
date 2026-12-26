import { expect, test, type Page } from '@playwright/test';

let tenant: string;
let name: string;
/** Ruft ein Werkzeug auf, wie es die KI tut */
const ai = async (page: Page, tool: string, args: object) => {
  const res = await page.request.post('/mcp', {
    headers: { accept: 'application/json, text/event-stream' },
    data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: { customer: name, ...args } } },
  });
  const text = await res.text();
  const { result } = JSON.parse(text.startsWith('{') ? text : text.split('\n').find((l) => l.startsWith('data:'))!.slice(5));
  expect(result.isError, result.content[0].text).toBeFalsy();
  return result.content[0].text as string;
};
const plan = async (page: Page) => (await (await page.request.get(`/api/tenants/${tenant}/plan`)).json()).doc;

test.beforeEach(async ({ page }) => {
  name = `KI-Firma ${test.info().testId}`;
  await page.request.put('/api/me', { data: { name: 'Tester' } });
  tenant = (await (await page.request.post('/api/tenants', { data: { name, template: 'demo' } })).json()).id;
  await page.addInitScript((id) => localStorage.setItem('infradesk.tenant', id), tenant);
  await page.goto('/');
  await expect(page.getByRole('button', { name: /^Kunde: / })).toBeVisible();
});

const allow = (page: Page) => page.request.put(`/api/tenants/${tenant}/ai`, { data: { ai: 'propose' } });
const suggest = { title: 'Zweiter Switch', reason: 'Der erste ist voll.', operations: [{ op: 'add_device', type: 'switch-24', name: 'SW-NEU', at: 'Netzwerkschrank' }] };

test('KI-Zugriff einschalten zeigt, wie man verbindet', async ({ page }) => {
  await page.getByRole('button', { name: 'Weitere Aktionen' }).click();
  await page.getByRole('button', { name: 'KI-Zugriff' }).click();
  const box = page.getByRole('dialog', { name: 'KI-Zugriff' });
  await expect(box).toContainText('Die KI sieht diesen Kunden nicht.');
  await box.getByRole('button', { name: 'Vorschlagen', exact: true }).click();
  await expect(box).toContainText('claude mcp add');
  await expect(box).toContainText('mcp-stdio.mjs');
  expect(await ai(page, 'list_maintenance', {})).toContain('title');
});

test('Vorschlag erscheint von selbst, lässt sich ansehen und übernehmen', async ({ page }) => {
  await allow(page);
  await ai(page, 'propose_changes', suggest);
  await page.getByRole('button', { name: 'Vorschlag 1' }).click();
  await expect(page.getByRole('dialog')).toContainText('Der erste ist voll.');
  await page.getByRole('button', { name: 'Im Plan ansehen' }).click();
  await expect(page.locator('[data-mark=new]')).toBeVisible();
  await expect(page.locator('[data-device="SW-NEU"][data-side=front]')).toBeVisible();

  // Die Vorschau ist nicht änderbar und wird nicht gespeichert
  await page.locator('[data-device="SW-NEU"][data-side=front]').press('Enter');
  await page.getByRole('complementary', { name: 'Details' }).getByLabel('Name', { exact: true }).fill('X');
  await expect(page.getByRole('status')).toContainText('nur eine Vorschau');
  expect((await plan(page)).devices.map((d: { name: string }) => d.name)).not.toContain('SW-NEU');

  await page.getByRole('region', { name: 'Vorschau' }).getByRole('button', { name: 'Übernehmen' }).click();
  await expect(page.getByRole('region', { name: 'Vorschau' })).toBeHidden();
  await expect(page.getByRole('button', { name: /^Vorschlag/ })).toBeHidden();
  await expect(page.locator('[data-device="SW-NEU"][data-side=front]')).toBeVisible();
  expect((await plan(page)).devices.map((d: { name: string }) => d.name)).toContain('SW-NEU');
  await page.getByRole('button', { name: 'Protokoll' }).click();
  await expect(page.getByText('Vorschlag der KI, freigegeben')).toBeVisible();
});

test('Vorschau schließen und ablehnen lassen den Plan, wie er war', async ({ page }) => {
  await allow(page);
  const before = await plan(page);
  await ai(page, 'propose_changes', { title: 'Umbau', operations: [{ op: 'remove', kind: 'item', target: 'Anna Berger' }, { op: 'add_item', kind: 'rack', name: 'Neuer Schrank', x: 300, y: 300 }] });
  await page.getByRole('button', { name: 'Vorschlag 1' }).click();
  await page.getByRole('button', { name: 'Im Plan ansehen' }).click();
  await expect(page.locator('[data-mark=gone]')).toHaveCount(1);
  await expect(page.locator('[data-mark=new]')).toHaveCount(1);
  const bar = page.getByRole('region', { name: 'Vorschau' });
  await bar.getByRole('button', { name: 'Schließen' }).click();
  await expect(page.locator('[data-preview]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Anna Berger', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Vorschlag 1' }).click();
  await page.getByRole('button', { name: 'Ablehnen' }).click();
  await expect(page.getByRole('button', { name: /^Vorschlag/ })).toBeHidden();
  expect(await plan(page)).toEqual(before);
});
