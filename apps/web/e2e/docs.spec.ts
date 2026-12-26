import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

const details = (page: Page) => page.getByRole('complementary', { name: 'Details' });
const area = (page: Page, name: string) => page.getByRole('navigation', { name: 'Bereiche' }).getByRole('button', { name }).click();
const saved = (page: Page) => page.waitForResponse((r) => r.url().endsWith('/changes') && r.ok());

/** Echtes Foto aus dem Browser, größer als nötig */
const photo = async (page: Page) =>
  Buffer.from(
    await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 3000;
      c.height = 1500;
      const g = c.getContext('2d')!;
      g.fillStyle = '#2f7de1';
      g.fillRect(0, 0, 3000, 1500);
      return c.toDataURL('image/png').split(',')[1]!;
    }),
    'base64',
  );

let tenant: string;
let errors: string[];
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.request.put('/api/me', { data: { name: 'Tester' } });
  tenant = (await (await page.request.post('/api/tenants', { data: { name: `Testfirma ${test.info().testId}`, template: 'demo' } })).json()).id;
  await page.addInitScript((id) => localStorage.setItem('infradesk.tenant', id), tenant);
  await page.goto('/');
});
test.afterEach(() => expect(errors).toEqual([]));

test('Foto und Dokument zum Schrank ablegen, beschriften, löschen und zurückholen', async ({ page }) => {
  await area(page, 'Schränke');
  await page.getByRole('button', { name: 'Details und Fotos' }).click();
  const done = saved(page);
  await details(page).getByLabel('Fotos und Dokumente wählen').setInputFiles([
    { name: 'Schrank.png', mimeType: 'image/png', buffer: await photo(page) },
    { name: 'Vertrag.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 Test') },
  ]);
  await done;
  await details(page).getByRole('button', { name: 'Foto Schrank.jpg' }).click();
  const box = page.getByRole('dialog', { name: 'Foto' });
  // Verkleinert auf 2000 Pixel
  await expect.poll(() => box.getByRole('img').evaluate((i: HTMLImageElement) => `${i.naturalWidth}x${i.naturalHeight}`)).toBe('2000x1000');
  const named = saved(page);
  await box.getByLabel('Was ist zu sehen?').fill('Vorderseite nach dem Umbau');
  await named;
  await box.getByRole('button', { name: 'Schließen' }).click();

  await area(page, 'Doku');
  await expect(page.getByRole('heading', { name: 'Netzwerkschrank' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Vertrag\.pdf/ })).toBeVisible();
  await page.getByRole('button', { name: 'Foto Vorderseite nach dem Umbau' }).click();
  const gone = saved(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Löschen' }).click();
  await gone;
  await expect(page.getByRole('button', { name: /^Foto Vorderseite/ })).toBeHidden();
  const back = saved(page);
  await page.getByRole('button', { name: /^Rückgängig/ }).click();
  await back;
  await page.reload();
  await area(page, 'Doku');
  await expect(page.getByRole('button', { name: 'Foto Vorderseite nach dem Umbau' })).toBeVisible();
});

test('Sicherung enthält Fotos und lässt sich bei einem anderen Kunden laden', async ({ page }) => {
  await area(page, 'Doku');
  const done = saved(page);
  await page.getByLabel('Fotos und Dokumente wählen').setInputFiles({ name: 'Plan.png', mimeType: 'image/png', buffer: await photo(page) });
  await done;
  await page.getByRole('button', { name: 'Weitere Aktionen' }).click();
  const file = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Als Datei sichern' }).click();
  const buffer = await readFile(await (await file).path());

  await page.getByRole('button', { name: /^Kunde: / }).click();
  await page.getByRole('button', { name: 'Neuer Kunde' }).click();
  await page.getByLabel('Name des Kunden').fill('Umzug');
  await page.getByRole('button', { name: 'Anlegen', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Kunde: Umzug' })).toBeVisible();
  const loaded = saved(page);
  await page.locator('input[accept*=json]').setInputFiles({ name: 'sicherung.json', mimeType: 'application/json', buffer });
  await loaded;
  await area(page, 'Doku');
  const image = page.getByRole('button', { name: 'Foto Plan.jpg' }).locator('img');
  await expect.poll(() => image.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(2000);
});

test('Bericht und Etiketten herunterladen', async ({ page }) => {
  await area(page, 'Doku');
  await page.getByRole('button', { name: 'Bericht' }).click();
  await page.getByRole('checkbox', { name: /Personen und Arbeitsplätze/ }).uncheck();
  const report = page.waitForEvent('download');
  await page.getByRole('button', { name: 'PDF erstellen' }).click();
  expect((await report).suggestedFilename()).toMatch(/^IT-Dokumentation Testfirma .*\.pdf$/);
  expect((await readFile(await (await report).path())).subarray(0, 5).toString()).toBe('%PDF-');

  await page.getByRole('button', { name: 'QR-Etiketten' }).click();
  await expect(page.getByText('ein Handy erreicht sie nicht')).toBeVisible();
  await page.getByLabel('Adresse von InfraDesk im QR-Code').fill('https://infradesk.example.at');
  await page.getByRole('checkbox', { name: /^SW-01/ }).check();
  const labels = page.waitForEvent('download');
  await page.getByRole('button', { name: '5 Etiketten erstellen' }).click();
  expect((await labels).suggestedFilename()).toMatch(/^Etiketten /);
});

test('Gescanntes Etikett öffnet Schrank und Gerät beim richtigen Kunden', async ({ page }) => {
  const other = (await (await page.request.post('/api/tenants', { data: { name: 'Gescannt', template: 'demo' } })).json()).id as string;
  const { doc } = await (await page.request.get(`/api/tenants/${other}/plan`)).json();
  const id = (list: { id: string; name: string }[], name: string) => list.find((x) => x.name === name)!.id;
  await page.goto(`/#ansehen=${other}/${id(doc.items, 'Serverschrank')}`);
  await expect(page.getByRole('button', { name: 'Kunde: Gescannt' })).toBeVisible();
  await expect(details(page).getByLabel('Name', { exact: true })).toHaveValue('Serverschrank');
  await expect(page).toHaveURL(/\/$/);
  await page.goto(`/#ansehen=${other}/${id(doc.devices, 'SW-01')}`);
  await expect(details(page).getByLabel('Name', { exact: true })).toHaveValue('SW-01');
  await page.goto(`/#ansehen=${crypto.randomUUID()}/x`);
  await expect(page.getByRole('status')).toContainText('Dieses Etikett gehört zu einem Kunden');
});
