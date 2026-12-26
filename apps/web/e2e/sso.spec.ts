import { expect, test, type Browser, type Page } from '@playwright/test';
import { openTestProvider } from '../../api/test/provider';

/** Eigener Dienst und ein Testanbieter statt Microsoft 365 oder Keycloak */
const baseURL = 'http://localhost:5184';
test.use({ baseURL });
test.describe.configure({ mode: 'serial' });

const SECRET = 'Lange Leitung 42';
let idp: Awaited<ReturnType<typeof openTestProvider>>;
test.beforeAll(async () => {
  idp = await openTestProvider({ 's-1': 'eva@firma.at', 's-2': 'dominik@firma.at', 's-3': 'fremd@anderswo.at' });
});
test.afterAll(() => idp.close());

const open = async (page: Page, entry: string) => {
  await page.getByRole('button', { name: 'Weitere Aktionen' }).click();
  await page.getByRole('button', { name: entry }).click();
};
const fresh = async (browser: Browser, url = '/') => {
  const page = await (await browser.newContext({ baseURL })).newPage();
  await page.goto(url);
  return page;
};
const ready = (page: Page) => expect(page.getByRole('button', { name: /^Kunde: / })).toBeVisible();
const sso = async (page: Page, who: string) => {
  await page.getByRole('button', { name: 'Mit Keycloak anmelden' }).click();
  await page.getByRole('link', { name: who }).click();
};

test('Anbieter einrichten, einladen, ohne Passwort anmelden', async ({ page, browser }) => {
  await page.request.put('/api/me', { data: { name: 'Dominik' } });
  await page.request.post('/api/tenants', { data: { name: 'Alpha', template: 'demo' } });
  await page.request.post('/api/auth/enable', { data: { login: 'dominik', password: SECRET } });
  await page.goto('/');
  await open(page, 'Benutzer und Rechte');
  const box = page.getByRole('dialog');
  await box.getByRole('button', { name: 'Anmeldung über SSO' }).click();
  await box.getByRole('button', { name: 'Neuer Anbieter' }).click();
  await expect(box).toContainText('Microsoft Entra');
  await box.getByRole('combobox', { name: 'Anbieter' }).selectOption('other');
  await expect(box).toContainText(`${baseURL}/api/auth/sso/callback`);
  await box.getByLabel(/^Adresse des Anbieters/).fill(`${idp.issuer}-falsch`);
  await box.getByLabel('Client-ID').fill(idp.clientId);
  await box.getByLabel('Client-Geheimnis').fill(idp.secret);
  await box.getByRole('button', { name: 'Anlegen' }).click();
  await expect(box.getByRole('alert')).toContainText('antwortet kein Anbieter');
  await box.getByLabel(/^Adresse des Anbieters/).fill(idp.issuer);
  await box.getByRole('button', { name: 'Anlegen' }).click();
  await expect(box.getByRole('button', { name: /^Keycloak/ })).toContainText('0 Benutzer');
  await box.getByRole('button', { name: 'Alle Benutzer' }).click();

  await box.getByRole('button', { name: 'Neuer Benutzer' }).click();
  await box.getByLabel('Name', { exact: true }).fill('Eva Muster');
  await box.getByLabel(/^Anmeldename/).fill('eva');
  await box.getByLabel('Recht für Alpha').selectOption('edit');
  await box.getByRole('button', { name: 'Anlegen' }).click();
  await expect(box).toContainText('oder ein SSO-Konto verbinden');
  const link = (await box.locator('pre').textContent())!;

  const eva = await fresh(browser, link);
  await sso(eva, 'eva@firma.at');
  await ready(eva);
  await open(eva, 'Dein Konto');
  await expect(eva.getByRole('region', { name: 'Anmeldung über SSO' })).toContainText('Verbunden als eva@firma.at');
  await expect(eva.getByRole('heading', { name: 'Passwort ändern' })).toBeHidden();
});

test('Fremde Konten und Abbrechen zeigen, woran es liegt', async ({ browser }) => {
  const page = await fresh(browser);
  await sso(page, 'fremd@anderswo.at');
  await expect(page.getByRole('alert')).toContainText('noch mit keinem Benutzer verbunden');
  await sso(page, 'Abbrechen');
  await expect(page.getByRole('alert')).toContainText('abgebrochen');
  // Der Text kommt nie aus dem Link
  await page.goto('/#sso=Ruf-diese-Nummer-an');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Anmelden' })).toBeVisible();
  await expect(page.getByRole('alert')).toBeHidden();
});

test('Eigenes Konto mit Passwort verbinden und wieder trennen', async ({ page, browser }) => {
  await page.goto('/');
  await page.getByLabel('Anmeldename').fill('dominik');
  await page.getByLabel('Passwort').fill(SECRET);
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await ready(page);
  await open(page, 'Dein Konto');
  const box = page.getByRole('region', { name: 'Anmeldung über SSO' });
  await box.getByRole('button', { name: 'Keycloak verbinden' }).click();
  await box.getByLabel(/Passwort in InfraDesk/).fill(SECRET);
  await box.getByRole('button', { name: 'Weiter zu Keycloak' }).click();
  await page.getByRole('link', { name: 'dominik@firma.at' }).click();
  await expect(page.getByRole('status')).toContainText('Dein Konto ist verbunden');

  const other = await fresh(browser);
  await sso(other, 'dominik@firma.at');
  await ready(other);

  await open(page, 'Dein Konto');
  await box.getByRole('button', { name: 'Keycloak trennen' }).click();
  await box.getByLabel(/Passwort in InfraDesk/).fill(SECRET);
  await box.getByRole('button', { name: 'Trennen', exact: true }).click();
  await expect(box).toContainText('Nicht verbunden');
});

test('Abgelaufene Anmeldung: erneut über SSO in einem zweiten Fenster, ohne eine Änderung zu verlieren', async ({ browser }) => {
  const page = await fresh(browser);
  await sso(page, 'eva@firma.at');
  await ready(page);
  await page.getByRole('button', { name: 'Personen' }).click();
  await page.context().clearCookies();
  await page.getByRole('row').nth(1).getByRole('textbox').first().fill('Anna Neu');
  const again = page.getByRole('dialog', { name: 'Bitte wieder anmelden' });
  await expect(again.getByLabel(/^Passwort/)).toBeHidden();
  const popup = page.waitForEvent('popup');
  await again.getByRole('button', { name: 'Mit Keycloak anmelden' }).click();
  const small = await popup;
  const saved = page.waitForResponse((r) => r.url().endsWith('/changes') && r.ok());
  const closed = small.waitForEvent('close');
  await small.getByRole('link', { name: 'eva@firma.at' }).click();
  await Promise.all([saved, closed]);
  await expect(again).toBeHidden();
  await page.reload();
  await page.getByRole('button', { name: 'Personen' }).click();
  await expect(page.locator('input[value="Anna Neu"]')).toHaveCount(1);
});
