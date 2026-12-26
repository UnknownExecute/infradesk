import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.request.put('/api/me', { data: { name: 'Tester' } });
  const { id } = await (await page.request.post('/api/tenants', { data: { name: `Testfirma ${test.info().testId}`, template: 'demo' } })).json();
  await page.addInitScript((t) => localStorage.setItem('infradesk.tenant', t), id);
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Bereiche' }).getByRole('button', { name: 'Wartung' }).click();
});

test('Sicherheitsaufgabe einplanen, mit Mangel abschließen und nachweisen', async ({ page }) => {
  await page.getByRole('button', { name: 'Sicherheit (ISO 27001)' }).click();
  await page.getByRole('button', { name: 'Zugriffsrechte prüfen einplanen' }).click();
  const row = page.getByRole('row', { name: /Zugriffsrechte prüfen/ });
  await expect(row).toContainText('im Plan');
  await row.getByRole('button', { name: 'Zugriffsrechte prüfen' }).click();
  const box = page.getByRole('dialog');
  await expect(box).toContainText('Anhang A 5.18, 8.2');
  await box.getByRole('checkbox', { name: 'Liste aller Konten ziehen' }).check();
  await box.getByRole('button', { name: 'Mängel gefunden' }).click();
  await expect(box.getByRole('button', { name: /^Abschließen/ })).toBeDisabled();
  await box.getByLabel(/Welche Mängel/).fill('Altes Konto aktiv');
  await box.getByRole('button', { name: /^Abschließen/ }).click();
  await expect(row).toContainText('mit Mängeln');

  await page.getByRole('button', { name: 'Nachweise' }).click();
  const proof = page.getByRole('row', { name: /Zugriffsrechte prüfen/ });
  await expect(proof).toContainText('Altes Konto aktiv');
  await expect(proof).toContainText('1 von 4 Schritten');
  await expect(proof).toContainText('Tester');
  await page.getByRole('button', { name: 'Termine' }).click();
  await expect(page.getByRole('button', { name: /Mangel beheben: Zugriffsrechte prüfen/ })).toBeVisible();
});

test('Alle fehlenden Aufgaben auf einmal einplanen', async ({ page }) => {
  await page.getByRole('button', { name: 'Sicherheit (ISO 27001)' }).click();
  await page.getByRole('button', { name: 'Alle fehlenden einplanen' }).click();
  await expect(page.getByText('17 von 17 Aufgaben')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Alle fehlenden einplanen' })).toBeHidden();
});
