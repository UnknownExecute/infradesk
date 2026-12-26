import { expect, test, type Locator, type Page } from '@playwright/test';

/** Eine graue Kachel statt des echten Kartenservers */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mM8c+bMfwAGgwLxHbU5mgAAAABJRU5ErkJggg==', 'base64');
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
const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Bereiche' }).getByRole('button', { name });

let errors: string[];
let tiles: string[];
test.beforeEach(async ({ page }) => {
  errors = [];
  tiles = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.route('https://tile.openstreetmap.org/**', (r) => (tiles.push(r.request().url()), r.fulfill({ contentType: 'image/png', body: PNG })));
  await page.request.put('/api/me', { data: { name: 'Tester' } });
  const { id } = await (await page.request.post('/api/tenants', { data: { name: `Orte ${test.info().testId}`, template: 'demo' } })).json();
  await page.addInitScript((t) => localStorage.getItem('infradesk.tenant') ?? localStorage.setItem('infradesk.tenant', t), id);
  await page.goto('/');
  await nav(page, 'Standorte').click();
});
test.afterEach(() => expect(errors).toEqual([]));

test('Standort anlegen, Firewall dazu und Tunnel ziehen', async ({ page }) => {
  await page.getByRole('button', { name: 'Standort', exact: true }).click();
  await details(page).getByLabel('Name', { exact: true }).fill('Büro Wien');
  await details(page).getByRole('button', { name: 'Firewall' }).click();
  await expect(page.locator('[data-gateway=FW-01]')).toHaveCount(1);
  await details(page).getByLabel('Neuer IP-Bereich').fill('10.0.5.0/24');
  await details(page).getByRole('button', { name: 'Eintragen' }).click();
  await expect(details(page).getByRole('alert')).toHaveCount(0);
  await page.getByLabel('Details schließen').click();
  await settle(page.locator('[data-gateway=FW-01]'));

  const [from, to] = [await center(page.locator('[data-gateway=FW-01] circle').last()), await center(page.locator('[data-gateway=RT-01] circle').last())];
  await pull(page, from, to);
  await expect(details(page).getByRole('heading', { name: 'Büro Wien – Zentrale Linz' })).toBeVisible();
  // Erst durch den Tunnel stören sich die gleichen Netze
  await page.getByRole('button', { name: /nutzen denselben IP-Bereich/ }).click();
  await expect(details(page).getByRole('alert')).toContainText('Zentrale Linz nutzt einen überschneidenden Bereich (10.0.0.0/16)');

  await details(page).getByRole('button', { name: 'Raumplan öffnen' }).click();
  await expect(page.locator('[data-item=gateway]')).toHaveCount(1);
  await page.waitForResponse((r) => r.url().endsWith('/changes') && r.ok(), { timeout: 3000 }).catch(() => undefined);
  await page.reload();
  await nav(page, 'Standorte').click();
  await expect(page.locator('[data-site="Büro Wien"]')).toHaveCount(1);
  await expect(page.locator('[data-tunnel]')).toHaveCount(4);
});

test('Ausfall der zentralen Firewall schneidet Standorte ab', async ({ page }) => {
  await page.locator('[data-gateway=RT-01]').click();
  await details(page).getByRole('button', { name: 'Ausfall durchspielen' }).click();
  await expect(details(page)).toContainText('Ohne Verbindung zu Zentrale Linz: Filiale Graz, Lager Salzburg');
  await expect(page.getByText('Abgeschnitten')).toHaveCount(2);
  await expect(page.locator('[data-tunnel][data-state=down]')).toHaveCount(3);
  await page.getByRole('button', { name: 'Beenden', exact: true }).click();
  await expect(page.locator('[data-tunnel][data-state=down]')).toHaveCount(1);
});

test('Vom Schema in den Raumplan und durch den Tunnel zum anderen Standort', async ({ page }) => {
  await page.getByRole('button', { name: 'Raumplan Filiale Graz öffnen' }).click();
  await expect(page.locator('[data-name="Platz GRZ 1"]')).toHaveCount(1);
  await expect(page.locator('[data-name="Platz 1"]')).toHaveCount(0);
  await expect(page.locator('[data-portal="Lager Salzburg"]')).toHaveAttribute('data-state', 'down');
  await page.getByRole('button', { name: 'Zum Standort Zentrale Linz' }).click();
  await expect(page.getByRole('button', { name: 'Anna Berger', exact: true })).toBeVisible();
  await expect(page.getByLabel('Standort wählen')).toHaveValue('main');

  // Neues landet am offenen Standort
  await page.getByLabel('Standort wählen').selectOption({ label: 'Lager Salzburg' });
  await page.getByRole('button', { name: 'Einrichten' }).click();
  await page.getByRole('complementary', { name: 'Bausteine' }).getByRole('button', { name: 'Sofa', exact: true }).click();
  await expect(page.locator('[data-item=sofa]')).toHaveCount(1);
  await page.getByLabel('Standort wählen').selectOption({ label: 'Filiale Graz' });
  await expect(page.locator('[data-item=sofa]')).toHaveCount(0);
});

test('Karte zeigt Standorte, findet Adressen und merkt sich die Ansicht', async ({ page }) => {
  expect(tiles).toEqual([]);
  const asked: string[] = [];
  await page.route('https://nominatim.openstreetmap.org/**', (r) => (asked.push(new URL(r.request().url()).searchParams.get('q')!), r.fulfill({ json: [{ lat: '48.2084', lon: '16.3731' }] })));
  await page.getByRole('button', { name: 'Karte', exact: true }).click();
  await expect(page.locator('[data-site]')).toHaveCount(3);
  await expect(page.getByRole('link', { name: 'OpenStreetMap' })).toBeVisible();
  await expect.poll(() => tiles.length).toBeGreaterThan(5);
  expect(tiles.length).toBeLessThan(80);

  await page.getByRole('button', { name: 'Standort', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Nicht auf der Karte' })).toContainText('Standort 2');
  await details(page).getByLabel('Adresse').fill('Stephansplatz, Wien');
  expect(asked).toEqual([]);
  await details(page).getByRole('button', { name: 'Auf der Karte finden' }).click();
  await expect(page.locator('[data-site="Standort 2"]')).toBeVisible();
  expect(asked).toEqual(['Stephansplatz, Wien']);
  await expect(page.getByRole('region', { name: 'Nicht auf der Karte' })).toHaveCount(0);

  await page.getByLabel('Details schließen').click();
  await page.getByRole('button', { name: 'Alles zeigen' }).click();
  await settle(page.locator('[data-site="Filiale Graz"]'));
  await page.locator('[data-site="Filiale Graz"] circle').last().click();
  await details(page).getByRole('button', { name: 'Auf der Karte zeigen' }).click();
  await expect(page.locator('[data-footprint="Filiale Graz"]')).toBeVisible();

  await nav(page, 'Geräte').click();
  await nav(page, 'Standorte').click();
  await expect(page.getByRole('button', { name: 'Karte', exact: true })).toHaveAttribute('aria-pressed', 'true');
});
