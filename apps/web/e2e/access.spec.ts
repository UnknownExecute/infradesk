import { expect, test, type Browser, type Page } from '@playwright/test';
import { codeAt, stepNow } from '../../api/src/totp';

/** Eigener Dienst, weil sich die Anmeldung nicht mehr ausschalten lässt */
test.use({ baseURL: 'http://localhost:5183' });
test.describe.configure({ mode: 'serial' });

const SECRET = 'Lange Leitung 42';
const menu = async (page: Page, entry: string) => {
  await page.getByRole('button', { name: 'Weitere Aktionen' }).click();
  await page.getByRole('button', { name: entry }).click();
};
const signIn = async (page: Page, login: string, password = SECRET) => {
  await page.getByLabel('Anmeldename').fill(login);
  await page.getByLabel('Passwort').fill(password);
  await page.getByRole('button', { name: 'Anmelden' }).click();
};
const fresh = async (browser: Browser, url = '/') => {
  const page = await (await browser.newContext({ baseURL: 'http://localhost:5183' })).newPage();
  await page.goto(url);
  return page;
};
const ready = (page: Page) => expect(page.getByRole('button', { name: /^Kunde: / })).toBeVisible();

test('Anmeldung einrichten, jemanden einladen, der nur ansehen darf', async ({ page, browser }) => {
  await page.request.put('/api/me', { data: { name: 'Dominik' } });
  for (const name of ['Alpha', 'Beta']) await page.request.post('/api/tenants', { data: { name, template: 'demo' } });
  await page.goto('/');
  await menu(page, 'Anmeldung einrichten');
  const box = page.getByRole('dialog');
  await box.getByLabel('Dein Anmeldename').fill('dominik');
  await box.getByLabel('Neues Passwort').fill(SECRET);
  await box.getByLabel('Noch einmal').fill('anders');
  await expect(box.getByRole('button', { name: 'Einrichten' })).toBeDisabled();
  await box.getByLabel('Noch einmal').fill(SECRET);
  await box.getByRole('button', { name: 'Einrichten' }).click();
  await expect(box).toBeHidden();

  await menu(page, 'Benutzer und Rechte');
  await box.getByRole('button', { name: 'Neuer Benutzer' }).click();
  await box.getByLabel('Name', { exact: true }).fill('Eva Muster');
  await box.getByLabel(/^Anmeldename/).fill('eva');
  await box.getByLabel('Recht für Beta').selectOption('view');
  await box.getByRole('button', { name: 'Anlegen' }).click();
  await expect(box).toContainText('Beta (nur ansehen)');
  await expect(box).toContainText('noch kein Passwort');
  const link = (await box.locator('pre').textContent())!;

  const eva = await fresh(browser, link);
  await expect(eva.getByRole('heading', { name: 'Hallo Eva Muster' })).toBeVisible();
  await eva.getByLabel('Neues Passwort').fill(SECRET);
  await eva.getByLabel('Noch einmal').fill(SECRET);
  await eva.getByRole('button', { name: 'Loslegen' }).click();
  await ready(eva);
  await expect(eva.getByText('Nur ansehen')).toBeVisible();
  // Nur der eigene Kunde, kein Verwalten
  await eva.getByRole('button', { name: /^Kunde: Beta/ }).click();
  await expect(eva.getByRole('list', { name: 'Kunden' }).getByRole('button')).toHaveText(['Beta']);
  await expect(eva.getByRole('button', { name: 'Neuer Kunde' })).toBeHidden();
  await eva.keyboard.press('Escape');
  // Einrichten und Ändern geht nicht
  await eva.getByRole('button', { name: 'Einrichten' }).click();
  await expect(eva.getByRole('status')).toContainText('nur ansehen');
  await eva.getByRole('button', { name: 'Personen' }).click();
  await eva.getByRole('row').nth(1).getByRole('textbox').first().fill('Geändert');
  await expect(eva.getByRole('row').nth(1).getByRole('textbox').first()).not.toHaveValue('Geändert');
  await eva.getByRole('button', { name: 'Weitere Aktionen' }).click();
  await expect(eva.getByRole('button', { name: 'Benutzer und Rechte' })).toBeHidden();
  await expect(eva.getByRole('button', { name: 'Sicherung laden' })).toBeHidden();
  await eva.getByRole('button', { name: 'Abmelden' }).click();
  await expect(eva.getByRole('heading', { name: 'Anmelden' })).toBeVisible();

  // Der Link gilt kein zweites Mal
  await eva.goto(link);
  await expect(eva.getByRole('heading', { name: 'Link ungültig' })).toBeVisible();
});

test('Mehr Rechte gelten im offenen Fenster, gesperrt ist sofort draußen', async ({ page, browser }) => {
  await page.goto('/');
  await signIn(page, 'dominik');
  await ready(page);
  const eva = await fresh(browser);
  await signIn(eva, 'eva', 'falsches Passwort');
  await expect(eva.getByRole('alert')).toContainText('stimmt nicht');
  await signIn(eva, 'eva');
  await expect(eva.getByText('Nur ansehen')).toBeVisible();

  await menu(page, 'Benutzer und Rechte');
  const box = page.getByRole('dialog');
  await box.getByRole('button', { name: /^Eva Muster/ }).click();
  await box.getByLabel('Recht für Beta').selectOption('edit');
  await box.getByRole('button', { name: 'Speichern' }).click();
  await expect(eva.getByText('Nur ansehen')).toBeHidden();

  await box.getByRole('button', { name: /^Eva Muster/ }).click();
  await box.getByLabel(/^Gesperrt/).check();
  await box.getByRole('button', { name: 'Speichern' }).click();
  await expect(eva.getByRole('dialog', { name: 'Bitte wieder anmelden' })).toBeVisible();
  await box.getByRole('button', { name: 'Zugriffsprotokoll' }).click();
  await expect(box).toContainText('Benutzer Eva Muster geändert: gesperrt');
});

test('Abgelaufene Anmeldung verliert keine Änderung', async ({ page }) => {
  await page.goto('/');
  await signIn(page, 'dominik');
  await ready(page);
  await page.getByRole('button', { name: 'Personen' }).click();
  await page.context().clearCookies();
  const name = page.getByRole('row').nth(1).getByRole('textbox').first();
  await name.fill('Anna Neu');
  const again = page.getByRole('dialog', { name: 'Bitte wieder anmelden' });
  await again.getByLabel('Passwort für dominik').fill(SECRET);
  const saved = page.waitForResponse((r) => r.url().endsWith('/changes') && r.ok());
  await again.getByRole('button', { name: 'Anmelden' }).click();
  await saved;
  await expect(again).toBeHidden();
  await page.reload();
  await page.getByRole('button', { name: 'Personen' }).click();
  await expect(page.locator('input[value="Anna Neu"]')).toHaveCount(1);
});

test('KI-Programm bekommt einen eigenen Schlüssel', async ({ page }) => {
  await page.goto('/');
  await signIn(page, 'dominik');
  await ready(page);
  await menu(page, 'KI-Zugriff');
  const box = page.getByRole('dialog');
  await box.getByRole('button', { name: 'Vorschlagen', exact: true }).click();
  await expect(box).not.toContainText('claude mcp add');
  await box.getByLabel('Name des Schlüssels').fill('Mein PC');
  await box.getByRole('button', { name: 'Anlegen' }).click();
  await expect(box).toContainText('INFRADESK_KEY');
  await expect(box).toContainText('Authorization: Bearer ifd_');
  await box.getByRole('button', { name: 'Schlüssel Mein PC löschen' }).click();
  await expect(box).not.toContainText('INFRADESK_KEY');
});

test('Zweiter Faktor: einrichten, mit Code und mit Ersatzcode anmelden, entfernen', async ({ page, browser }) => {
  await page.goto('/');
  await signIn(page, 'dominik');
  await ready(page);
  await menu(page, 'Dein Konto');
  const box = page.getByRole('region', { name: 'Zweiter Faktor' });
  await box.getByRole('button', { name: 'Einrichten' }).click();
  await expect(box.getByRole('img', { name: /QR-Code/ })).toBeVisible();
  const secret = (await box.locator('.font-mono').textContent())!.replace(/\s/g, '');
  await box.getByLabel(/^Der sechsstellige Code/).fill('000000');
  await box.getByRole('button', { name: 'Bestätigen' }).click();
  await expect(box.getByRole('alert')).toContainText('Der Code stimmt nicht');
  await box.getByLabel(/^Der sechsstellige Code/).fill(codeAt(secret, stepNow()));
  await box.getByRole('button', { name: 'Bestätigen' }).click();
  const [first] = (await box.locator('pre').textContent())!.split('\n');
  await box.getByRole('button', { name: 'Ich habe sie gespeichert' }).click();
  await expect(box).toContainText('Eingerichtet.');

  const other = await fresh(browser);
  await signIn(other, 'dominik');
  await expect(other.getByRole('heading', { name: 'Noch ein Code' })).toBeVisible();
  await other.getByLabel(/^Code aus der App/).fill(codeAt(secret, stepNow() + 1));
  await other.getByRole('button', { name: 'Anmelden' }).click();
  await ready(other);
  const third = await fresh(browser);
  await signIn(third, 'dominik');
  await third.getByLabel(/^Code aus der App/).fill(first!);
  await third.getByRole('button', { name: 'Anmelden' }).click();
  await ready(third);

  await box.getByLabel('Zum Ändern dein Passwort').fill(SECRET);
  await box.getByRole('button', { name: 'Entfernen' }).click();
  await expect(box).toContainText('Ein gestohlenes Passwort reicht dann nicht mehr.');
});
