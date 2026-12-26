import { expect, test, type Page } from '@playwright/test';

const open = async (page: Page) => {
  await page.request.put('/api/me', { data: { name: 'Tester' } });
  const { id } = await (await page.request.post('/api/tenants', { data: { name: `Testfirma ${test.info().testId}`, template: 'demo' } })).json();
  await page.addInitScript((t) => localStorage.setItem('infradesk.tenant', t), id);
  await page.goto('/');
  return id as string;
};

test('Warnungen ansehen, stumm schalten und beheben', async ({ page }) => {
  const id = await open(page);
  // Der Plan bekommt eine überfällige Wartung
  const { doc } = await (await page.request.get(`/api/tenants/${id}/plan`)).json();
  const task = { id: 'faellig', title: 'Filter tauschen', targetId: doc.devices[0].id, due: '2026-01-05', everyMonths: 6, steps: [] };
  expect((await page.request.post(`/api/tenants/${id}/changes`, { data: { changes: [{ kind: 'task', id: task.id, base: 0, data: task }] } })).ok()).toBe(true);
  await page.reload();

  const bell = page.getByRole('button', { name: /^\d+ Warnung/ });
  await bell.click();
  const box = page.getByRole('dialog');
  const late = box.getByRole('region', { name: 'Bald kümmern' });
  await expect(late).toContainText('Wartung überfällig: Filter tauschen');
  await box.getByRole('button', { name: 'Wartung überfällig: Filter tauschen: stumm schalten' }).click();
  await expect(box.getByRole('region', { name: 'Stumm geschaltet' })).toContainText('stumm geschaltet von Tester');
  await box.getByRole('button', { name: 'Wartung überfällig: Filter tauschen: wieder melden' }).click();
  await expect(late).toContainText('Filter tauschen');

  // Die Kundenliste zählt mit
  await box.getByRole('button', { name: 'Schließen' }).click();
  await page.getByRole('button', { name: /^Kunde: / }).click();
  await expect(page.getByRole('list', { name: 'Kunden' }).locator('[aria-current]')).toContainText(/\d$/);
  await page.keyboard.press('Escape');

  await bell.click();
  await box.getByRole('button', { name: 'Wartung überfällig: Filter tauschen: ansehen' }).click();
  await expect(page.getByRole('dialog').getByLabel('Aufgabe')).toHaveValue('Filter tauschen');
  await page.request.post(`/api/tenants/${id}/changes`, { data: { changes: [{ kind: 'task', id: task.id, base: 2, data: null }] } });
  await page.reload();
  await page.getByRole('button', { name: /Warnung/ }).click();
  await expect(box.getByRole('region', { name: 'Behoben in den letzten 14 Tagen' })).toContainText('Filter tauschen');
});

test('Programm beim Kunden anlegen und darüber scannen', async ({ page }) => {
  let online = false;
  let made = false;
  const agent = () => ({ id: '7b0f3c1e-0000-4000-8000-000000000001', name: 'Büro Linz', computer: online ? 'nuc' : null, version: online ? '0.10.0' : null, networks: online ? ['10.0.1.0/24'] : [], seenAt: online ? new Date().toISOString() : null, online });
  await page.route('**/api/state', async (r) => r.fulfill({ json: { ...(await (await r.fetch()).json()), server: true } }));
  await page.route('**/agents', (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: made ? [agent()] : [] });
    made = true;
    expect(r.request().postDataJSON()).toEqual({ name: 'Büro Linz' });
    return r.fulfill({ status: 201, json: { id: agent().id, token: 'ifa_test' } });
  });
  let started: unknown;
  await page.route('**/scan', (r) => {
    if (r.request().method() === 'POST') started = r.request().postDataJSON();
    return r.fulfill({ json: { server: true, last: null, networks: [], hosts: [] } });
  });
  await open(page);
  await page.getByRole('navigation', { name: 'Bereiche' }).getByRole('button', { name: 'Geräte' }).click();
  await page.getByRole('button', { name: 'Im Netz gefunden' }).click();
  await page.getByRole('button', { name: 'Programm einrichten' }).click();
  await page.getByRole('button', { name: 'Programm anlegen' }).click();
  const box = page.getByRole('dialog');
  await box.getByLabel('Name').fill('Büro Linz');
  await box.getByRole('button', { name: 'Anlegen' }).click();
  await expect(box).toContainText('INFRADESK_KEY=ifa_test');
  await expect(box.getByRole('status')).toContainText('Wartet');
  online = true;
  await expect(box.getByRole('status')).toContainText('Verbunden', { timeout: 8000 });
  await box.getByRole('button', { name: 'Fertig' }).click();
  await expect(page.getByRole('region', { name: 'Programm beim Kunden' })).toContainText('10.0.1.0/24');

  await page.getByRole('button', { name: 'Neue Anbindung' }).click();
  await expect(box.getByLabel('Wer ruft ab?')).toHaveValue(agent().id);
  await expect(box.getByLabel('Automatisch abrufen')).toHaveValue('15');
  await box.getByRole('button', { name: 'Schließen' }).click();

  await page.getByRole('button', { name: 'Im Netz gefunden' }).click();
  await page.getByLabel('Netz', { exact: true }).fill('10.0.1.0/24');
  await page.getByRole('button', { name: 'Scannen' }).click();
  await expect.poll(() => started).toEqual({ network: '10.0.1.0/24', agent: agent().id });
});
