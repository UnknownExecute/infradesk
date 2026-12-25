import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.request.put('/api/me', { data: { name: 'Tester' } });
  const { id } = await (await page.request.post('/api/tenants', { data: { name: `Testfirma ${test.info().testId}`, template: 'demo' } })).json();
  await page.route('**/api/support?*', (r) => r.fulfill({ json: { postgresql: [{ cycle: '13', eol: '2025-11-13' }], debian: [{ cycle: '12', eol: '2099-01-01' }, { cycle: '11', eol: true }] } }));
  await page.addInitScript((t) => localStorage.setItem('infradesk.tenant', t), id);
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Bereiche' }).getByRole('button', { name: 'Dienste' }).click();
});

test('Dienste zeigen, was keine Sicherheitsupdates mehr bekommt', async ({ page }) => {
  const host = page.getByRole('region', { name: 'SRV-01' });
  await expect(host.getByRole('button', { name: /^PostgreSQL/ })).toContainText('Keine Sicherheitsupdates mehr');
  await expect(host.getByRole('button', { name: /^VM Datenbank/ })).not.toContainText('Sicherheitsupdates');
});

test('Dienst anlegen, beschreiben und wiederfinden', async ({ page }) => {
  await page.getByRole('button', { name: 'Dienst auf SRV-01 anlegen' }).click();
  const box = page.getByRole('dialog');
  await box.getByLabel('Name').fill('Wiki');
  await box.getByLabel('Läuft in').selectOption({ label: 'VM Datenbank' });
  await box.getByLabel('Produkt').selectOption({ label: 'Debian' });
  await box.getByLabel('Version').fill('11.2');
  await expect(box).toContainText('keine Sicherheitsupdates mehr');
  await box.getByLabel('Port').fill('99999');
  await box.getByLabel('Port').blur();
  await expect(page.getByRole('status')).toContainText('65535');
  await box.getByLabel('Adresse der Oberfläche').fill('wiki.intern');
  await box.getByRole('checkbox', { name: 'PostgreSQL' }).check();
  await box.getByRole('button', { name: 'Fertig' }).click();
  await expect(page.getByRole('link', { name: 'Wiki öffnen' })).toHaveAttribute('href', 'https://wiki.intern');
  await page.waitForTimeout(600);
  await page.reload();
  await expect(page.getByRole('button', { name: /^Kunde: / })).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.getByLabel('Suchbegriff').fill('wiki');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('checkbox', { name: 'PostgreSQL' })).toBeChecked();
});

test('Serverausfall nennt die Dienste, die mitfallen', async ({ page }) => {
  await page.getByRole('button', { name: 'SRV-01', exact: true }).click();
  const details = page.getByRole('complementary', { name: 'Details' });
  await details.getByRole('button', { name: 'Ausfall durchspielen' }).click();
  await expect(details.getByRole('status')).toContainText('Warenwirtschaft');
});
