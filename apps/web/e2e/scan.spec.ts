import { expect, test } from '@playwright/test';

const host = (ip: string, mac: string, extra = {}) => ({ key: mac, ip, mac, ports: [], firstSeen: '2026-12-25T10:00:00Z', lastSeen: '2026-12-25T10:00:00Z', ignored: false, current: true, ...extra });

test('Funde aus dem Netz aufnehmen, abgleichen und ignorieren', async ({ page }) => {
  await page.request.put('/api/me', { data: { name: 'Tester' } });
  const { id } = await (await page.request.post('/api/tenants', { data: { name: `Testfirma ${test.info().testId}`, template: 'demo' } })).json();
  const hosts = [host('10.0.1.11', '00:11:22:00:00:01'), host('10.0.1.77', '00:11:22:00:00:02', { name: 'epson.lan', ports: [9100] }), host('10.0.1.78', '02:11:22:00:00:03')];
  await page.route('**/scan', (r) => r.fulfill({ json: { last: { network: '10.0.1.0/24', at: '2026-12-25T10:00:00Z', error: null }, networks: [], hosts } }));
  await page.route('**/scan/ignore', (r) => {
    hosts.find((h) => h.key === r.request().postDataJSON().key)!.ignored = true;
    return r.fulfill({ json: {} });
  });
  await page.addInitScript((t) => localStorage.setItem('infradesk.tenant', t), id);
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Bereiche' }).getByRole('button', { name: 'Geräte' }).click();
  await page.getByRole('button', { name: 'Im Netz gefunden' }).click();

  const sw = page.getByRole('row', { name: /10\.0\.1\.11/ });
  await sw.getByRole('button', { name: 'MAC-Adresse übernehmen' }).click();
  await expect(sw).toContainText(/im Plan(?!,)/);

  await page.getByRole('row', { name: /epson/ }).getByRole('button', { name: 'In den Plan' }).click();
  const box = page.getByRole('dialog');
  await expect(box.getByLabel('Art')).toHaveValue('printer');
  await expect(box.getByLabel('Name')).toHaveValue('epson');
  await box.getByLabel('Wo steht es?').selectOption({ label: 'Drucker Flur, Flur' });
  await box.getByRole('button', { name: 'Eintragen' }).click();
  await expect(page.getByRole('row', { name: /epson/ })).toContainText(/im Plan(?!,)/);

  await page.getByRole('row', { name: /10\.0\.1\.78/ }).getByRole('button', { name: 'Ignorieren' }).click();
  await expect(page.getByRole('row', { name: /10\.0\.1\.78/ })).toBeHidden();
  await expect(page.getByRole('button', { name: '1 ignorierte zeigen' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Im Plan, aber nicht gefunden' })).toBeVisible();
});

test('Öffentliche Netze werden nicht gescannt', async ({ page }) => {
  await page.request.put('/api/me', { data: { name: 'Tester' } });
  const { id } = await (await page.request.post('/api/tenants', { data: { name: `Testfirma ${test.info().testId}`, template: 'demo' } })).json();
  await page.addInitScript((t) => localStorage.setItem('infradesk.tenant', t), id);
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Bereiche' }).getByRole('button', { name: 'Geräte' }).click();
  await page.getByRole('button', { name: 'Im Netz gefunden' }).click();
  await page.getByLabel('Netz', { exact: true }).fill('8.8.8.0/24');
  await page.getByRole('button', { name: 'Scannen' }).click();
  await expect(page.getByRole('alert')).toContainText('nur private Netze');
});
