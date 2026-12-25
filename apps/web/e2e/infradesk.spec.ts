import { expect, test, type Locator, type Page } from '@playwright/test';

const center = async (l: Locator) => {
  const b = (await l.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
const pull = async (page: Page, a: { x: number; y: number }, b: { x: number; y: number }) => {
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
};
/** Wartet, bis eine Kamerafahrt zu Ende ist */
const settle = async (l: Locator) => {
  let last = '';
  await expect(async () => {
    const now = JSON.stringify(await l.boundingBox());
    const same = now === last;
    last = now;
    expect(same).toBe(true);
  }).toPass({ intervals: [120], timeout: 5000 });
};
const details = (page: Page) => page.getByRole('complementary', { name: 'Details' });
const port = (page: Page, name: string) => page.locator(`[data-port="${name}"]`);

const firstName = (page: Page) => page.getByRole('row').nth(1).getByRole('textbox').first();
const saved = (page: Page) => page.waitForResponse((r) => r.url().endsWith('/changes') && r.ok());
const newTenant = async (page: Page, name: string, template: 'demo' | 'empty') => {
  await page.request.put('/api/me', { data: { name: 'Tester' } });
  return (await (await page.request.post('/api/tenants', { data: { name, template } })).json()).id as string;
};

let errors: string[];
let tenant: string;
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  // Jeder Test arbeitet mit einem eigenen Kunden
  tenant = await newTenant(page, `Testfirma ${test.info().testId}`, 'demo');
  await page.addInitScript((id) => localStorage.getItem('infradesk.tenant') ?? localStorage.setItem('infradesk.tenant', id), tenant);
  await page.goto('/');
  await expect(page.getByRole('button', { name: /^Kunde: / })).toBeVisible();
});
test.afterEach(() => expect(errors).toEqual([]));

test('Klick auf eine Person zeigt den Kabelweg bis zum Switch', async ({ page }) => {
  await page.getByRole('button', { name: 'Anna Berger', exact: true }).click();
  const way = page.getByRole('navigation', { name: 'Kabelweg' });
  await expect(way.getByRole('button')).toHaveText([/Anna Berger/, /Dose 01/, /Patchfeld A/, /SW-01/, '']);
  await way.getByRole('button', { name: /SW-01/ }).click();
  await expect(page.getByLabel('Schrank wählen')).toHaveValue(/.+/);
  await expect(details(page)).toContainText('PC-01 (Anna Berger)');
});

test('Schrank öffnen, Switch hineinziehen und Kabel stecken', async ({ page }) => {
  await page.getByRole('button', { name: 'Netzwerkschrank öffnen' }).click();
  const slot = page.locator('[data-device="RT-01"][data-side=front]');
  await settle(slot);
  const at = await center(slot);
  const unit = (await slot.boundingBox())!.height;
  // HE 6 liegt zwei Einheiten unter dem Router auf HE 8
  await pull(page, await center(page.locator('[data-type="tl-sg3428"]')), { x: at.x, y: at.y + 2 * unit });
  await expect(details(page).getByLabel('Name', { exact: true })).toHaveValue('SW-04');
  await expect(details(page)).toContainText('HE 6');

  await pull(page, await center(port(page, 'SW-04:1')), await center(port(page, 'RT-01:2')));
  await expect(details(page)).toContainText('RT-01');
  await expect(page.getByRole('navigation', { name: 'Kabelweg' })).toContainText('SW-04');

  // Belegter Platz wird abgelehnt
  await page.locator('[data-type="server-2u"]').scrollIntoViewIfNeeded();
  await pull(page, await center(page.locator('[data-type="server-2u"]')), at);
  await expect(page.getByRole('status')).toContainText('schon belegt');
});

test('SFP und RJ45 lassen sich nicht verbinden', async ({ page }) => {
  await page.getByRole('button', { name: 'Schränke' }).click();
  await settle(port(page, 'SW-01:27'));
  await pull(page, await center(port(page, 'SW-01:27')), await center(port(page, 'RT-01:3')));
  await expect(page.getByRole('status')).toContainText('passen nicht zusammen');
});

test('Gerät im Schrank verschieben und rückgängig machen', async ({ page }) => {
  await page.getByRole('button', { name: 'Schränke' }).click();
  const oc = page.locator('[data-device="Omada"][data-side=front]');
  await settle(oc);
  const from = await center(oc);
  const h = (await oc.boundingBox())!.height;
  await pull(page, { x: from.x - 100, y: from.y }, { x: from.x - 100, y: from.y + h });
  await expect(oc).toHaveAttribute('aria-label', /HE 6/);
  await page.keyboard.press('Control+z');
  await expect(oc).toHaveAttribute('aria-label', /HE 7/);
});

test('Leeren Plan einrichten: Raum, Tür, Schreibtisch, Person, Dose', async ({ page }) => {
  await page.getByLabel('Weitere Aktionen').click();
  await page.getByRole('button', { name: 'Leeren Plan beginnen' }).click();
  await page.getByRole('button', { name: 'Ersetzen' }).click();
  await page.getByRole('button', { name: 'Ersten Raum zeichnen' }).click();
  await pull(page, { x: 420, y: 260 }, { x: 900, y: 660 });
  await expect(details(page).getByLabel('Name', { exact: true })).toHaveValue('Raum 1');
  await page.getByLabel('Details schließen').click();

  const tool = (name: string) => page.getByRole('complementary', { name: 'Bausteine' }).getByRole('button', { name, exact: true });
  await pull(page, await center(tool('Schreibtisch')), { x: 660, y: 450 });
  await expect(page.locator('[data-item=desk]')).toHaveCount(1);
  await page.getByLabel('Wer sitzt hier?').selectOption('new');
  await details(page).getByLabel('Name', { exact: true }).fill('Max Muster');
  await details(page).getByRole('button', { name: 'PC', exact: true }).click();
  await pull(page, await center(tool('Tür')), { x: 700, y: 655 });
  await expect(page.locator('[data-opening=door]')).toHaveCount(1);
  await pull(page, await center(tool('Dose')), { x: 640, y: 275 });
  await expect(page.locator('[data-item=outlet]')).toHaveCount(1);

  await page.locator('[data-item=desk]').click();
  await details(page).getByRole('button', { name: 'Verbinden' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '1', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Kabelweg' })).toContainText('Dose 01');

  // Bleibt nach sofortigem Neuladen erhalten
  await page.reload();
  await expect(page.getByRole('button', { name: 'Max Muster', exact: true })).toBeVisible();
});

test('Möbel verschieben ist ein einziger Rückgängig-Schritt', async ({ page }) => {
  await page.getByRole('button', { name: 'Einrichten' }).click();
  const sofa = page.locator('[data-name="Wartebereich"]');
  await settle(sofa);
  const before = await sofa.getAttribute('transform');
  const c = await center(sofa);
  await pull(page, c, { x: c.x + 20, y: c.y - 60 });
  expect(await sofa.getAttribute('transform')).not.toBe(before);
  await page.getByLabel('Rückgängig (Strg Z)').click();
  await expect(sofa).toHaveAttribute('transform', before!);
});

test('Ausfall eines Switches zeigt betroffene Personen', async ({ page }) => {
  await page.getByRole('button', { name: 'Schränke' }).click();
  await page.locator('[data-device="SW-01"][data-side=front]').click({ position: { x: 30, y: 10 } });
  await page.getByRole('button', { name: 'Ausfall durchspielen' }).click();
  await expect(details(page).getByRole('status')).toContainText('13 Personen');
  await page.getByRole('button', { name: 'Im Raumplan ansehen' }).click();
  await expect(page.getByText('wird durchgespielt')).toBeVisible();
});

test('Wartung abschließen schreibt den Verlauf und plant neu', async ({ page }) => {
  await page.getByRole('button', { name: /^Wartung/ }).first().click();
  await page.getByRole('navigation', { name: 'Bereiche' }).getByRole('button', { name: /Wartung/ }).click();
  await page.getByRole('button', { name: /Akkus der USV prüfen/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('checkbox', { name: 'Selbsttest starten' }).check();
  await dialog.getByLabel('Notiz für den Verlauf').fill('Laufzeit 12 Minuten');
  await dialog.getByRole('button', { name: /Abschließen/ }).click();
  await expect(page.getByText('Akkus der USV prüfen: Laufzeit 12 Minuten')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Überfällig' })).toHaveCount(0);
});

test('Suche findet IP-Adressen und Personen', async ({ page }) => {
  await page.keyboard.press('Control+k');
  await page.getByLabel('Suchbegriff').fill('10.0.40.11');
  await page.keyboard.press('Enter');
  await expect(details(page).getByLabel('Name', { exact: true })).toHaveValue('SRV-01');
});

test('Ungültige Sicherung wird abgelehnt, gültige geladen', async ({ page }) => {
  const input = page.locator('input[type=file]');
  await input.setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"version":1}') });
  await expect(page.getByRole('status')).toContainText('keine gültige');
  await expect(page.getByRole('button', { name: 'Anna Berger', exact: true })).toBeVisible();
  await page.getByLabel('Weitere Aktionen').click();
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Als Datei sichern' }).click()]);
  await input.setInputFiles(await file.path());
  await expect(page.getByRole('status')).toContainText('Sicherung geladen');
});

test('Zwei Kunden bleiben getrennt', async ({ page }) => {
  await page.getByRole('button', { name: /^Kunde: / }).click();
  await page.getByRole('button', { name: 'Neuer Kunde' }).click();
  await page.getByLabel('Name des Kunden').fill('Zweitfirma');
  await page.getByRole('button', { name: 'Anlegen' }).click();
  await expect(page.getByRole('button', { name: 'Kunde: Zweitfirma' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Anna Berger', exact: true })).toHaveCount(0);
  await page.reload();
  await page.getByRole('button', { name: 'Kunde: Zweitfirma' }).click();
  await page.getByRole('button', { name: `Testfirma ${test.info().testId}`, exact: true }).click();
  await expect(page.getByRole('button', { name: 'Anna Berger', exact: true })).toBeVisible();
});

test('Protokoll nennt Person, Gerät und Änderung', async ({ page }) => {
  await page.getByRole('button', { name: 'Geräte' }).click();
  await page.keyboard.press('Control+k');
  await page.getByLabel('Suchbegriff').fill('SRV-01');
  await page.keyboard.press('Enter');
  const done = saved(page);
  await details(page).getByLabel('IP-Adresse').fill('10.0.40.99');
  await done;
  await page.getByRole('button', { name: 'Protokoll' }).click();
  const first = page.getByRole('main').getByRole('listitem').first();
  await expect(first).toContainText('Tester');
  await expect(first).toContainText('Gerät SRV-01 geändert: IP-Adresse von „10.0.40.11“ auf „10.0.40.99“');
});

test('Änderung aus einem anderen Fenster wird nicht überschrieben', async ({ page, context }) => {
  const other = await context.newPage();
  await other.goto('/');
  for (const p of [page, other]) await p.getByRole('button', { name: 'Personen' }).click();
  const done = saved(other);
  await firstName(other).fill('Erste Fassung');
  await done;
  // Ohne Fokuswechsel weiß das erste Fenster noch nichts davon
  await firstName(page).fill('Zweite Fassung');
  await expect(page.getByText('anderswo geändert')).toBeVisible();
  await expect(firstName(page)).toHaveValue('Erste Fassung');
  errors = errors.filter((e) => !e.includes('409'));
});

test('Ohne Verbindung geht nichts verloren', async ({ page }) => {
  await page.getByRole('button', { name: 'Personen' }).click();
  await page.route('**/changes', (r) => r.abort());
  await firstName(page).fill('Offline Geändert');
  await expect(page.getByText('Nicht gespeichert')).toBeVisible();
  await page.unroute('**/changes');
  await expect(page.getByText('Nicht gespeichert')).toHaveCount(0);
  await page.reload();
  await page.getByRole('button', { name: 'Personen' }).click();
  await expect(firstName(page)).toHaveValue('Offline Geändert');
  errors = errors.filter((e) => !e.includes('ERR_FAILED'));
});

test('Erster Start fragt nach Name und Kunde', async ({ page }) => {
  await page.goto('http://localhost:5182');
  await page.getByLabel(/Dein Name/).fill('Dominik');
  await page.getByLabel('Name des Kunden').fill('Musterfirma');
  await page.getByRole('button', { name: 'Loslegen' }).click();
  await expect(page.getByRole('button', { name: 'Kunde: Musterfirma' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Anna Berger', exact: true })).toBeVisible();
});

for (const area of ['Verkabelung', 'Geräte', 'Personen'])
  test(`${area} zeigt Daten`, async ({ page }) => {
    await page.getByRole('button', { name: area }).click();
    await expect(page.getByRole('row').nth(5)).toBeVisible();
  });

test('Kabel im Raumplan von der Dose zum Arbeitsplatz ziehen', async ({ page }) => {
  const box = page.locator('[data-name="Dose 02"]');
  const desk = page.getByRole('button', { name: 'Jonas Huber', exact: true });
  await settle(desk);
  // Der PC steckt schon, also fragt InfraDesk, was dazukommt
  await pull(page, await center(box), await center(desk));
  await page.getByRole('dialog').getByRole('button', { name: 'Telefon' }).click();
  await expect(details(page)).toContainText('TEL-10');
  await expect(details(page)).toContainText('Patchfeld B, Port 2');
  await expect(page.getByRole('navigation', { name: 'Kabelweg' })).toContainText('Dose 02');
  await page.getByRole('button', { name: /^Rückgängig/ }).click();
  await expect(details(page)).not.toContainText('TEL-10');
  await expect(details(page).getByRole('button', { name: 'Kabel an LAN abziehen' })).toHaveCount(1);

  // Wartet genau ein Gerät, steckt das Kabel sofort, auch vom Arbeitsplatz aus gezogen
  await details(page).getByRole('button', { name: 'Kabel an LAN abziehen' }).click();
  await expect(details(page)).not.toContainText('SW-01, Port 2');
  await settle(desk);
  await pull(page, await center(page.locator('[data-plug]')), await center(box));
  await expect(details(page)).toContainText('SW-01, Port 2');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Im Modus Einrichten verschiebt Ziehen die Dose, das Kabel hängt am Griff
  await page.getByRole('button', { name: 'Einrichten' }).click();
  await settle(desk);
  await box.click();
  await settle(desk);
  await pull(page, await center(page.locator('[data-plug]')), await center(desk));
  await expect(page.getByRole('dialog')).toContainText('Was bekommt das Kabel');
});
