import { expect, test, type Page } from '@playwright/test';

const open = async (page: Page) => {
  await page.request.put('/api/me', { data: { name: 'Tester' } });
  const { id } = await (await page.request.post('/api/tenants', { data: { name: `Testfirma ${test.info().testId}`, template: 'demo' } })).json();
  await page.addInitScript((t) => localStorage.setItem('infradesk.tenant', t), id);
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Bereiche' }).getByRole('button', { name: 'Geräte' }).click();
  await page.getByRole('button', { name: 'Anbindungen' }).click();
  return (await (await page.request.get(`/api/tenants/${id}/plan`)).json()).doc;
};

test('Proxmox und Firewall anbinden und übernehmen', async ({ page }) => {
  const list: object[] = [];
  const print = Array(32).fill('AB').join(':');
  await page.route('**/connections', (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: { ready: true, connections: list } });
    expect(r.request().postDataJSON()).toMatchObject({ kind: 'proxmox', user: 'infradesk@pve!lesen', fingerprint: print });
    const base = { port: 8006, sites: null, choices: null, fetchedAt: '2026-12-25T20:00:00Z', error: null, agentId: null, every: 0, failures: 0 };
    list.push(
      { ...base, id: 'a', kind: 'proxmox', host: '10.0.40.11', found: { notes: [], tunnels: [], machines: [
        { key: 'pve9', category: 'server', name: 'pve9', ip: '10.0.40.19', online: true, system: { name: 'Proxmox VE', product: 'proxmox-ve', version: '9.1.4' }, services: [{ kind: 'vm', name: 'Webserver', product: 'debian', version: '13', running: true }] },
      ] } },
      { ...base, id: 'b', kind: 'opnsense', host: '10.0.1.1', found: { notes: [], machines: [{ key: 'fw', category: 'firewall', name: 'fw', ip: '10.0.1.1', online: true, services: [], system: { name: 'OPNsense', product: 'opnsense', version: '26.7.1' } }],
        tunnels: [{ machine: 'fw', name: 'graz-vpn', type: 'ipsec', up: false, remote: '198.51.100.20' }] } },
    );
    return r.fulfill({ status: 201, json: list[0] });
  });
  await page.route('**/connections/check', (r) => r.fulfill({ json: { trusted: false, fingerprint: print } }));
  await open(page);

  await page.getByRole('button', { name: 'Neue Anbindung' }).click();
  const box = page.getByRole('dialog');
  await box.getByLabel('Adresse').fill('10.0.40.11');
  await box.getByLabel('Token-ID').fill('infradesk@pve!lesen');
  await box.getByLabel('Geheimnis').fill('geheim');
  await box.getByRole('button', { name: 'Verbinden' }).click();
  await expect(box).toContainText(print);
  await box.getByRole('button', { name: 'Stimmt, verbinden' }).click();
  await expect(box).toBeHidden();

  // Ein neuer Server braucht erst einen Platz, dann kommen seine VMs
  const pve = page.getByRole('region', { name: 'Proxmox 10.0.40.11' });
  await expect(pve).toContainText('nicht im Plan');
  await pve.getByRole('button', { name: 'In den Plan' }).click();
  await expect(box.getByLabel('Art')).toHaveValue('server-1u');
  await box.getByLabel('Wo steht es?').selectOption({ index: 1 });
  await box.getByRole('button', { name: 'Eintragen' }).click();
  await expect(pve).toContainText('Webserver neu (Debian 13)');
  await pve.getByRole('button', { name: 'Änderungen an pve9 übernehmen' }).click();
  await expect(pve).toContainText('Der Plan stimmt.');

  const fw = page.getByRole('region', { name: 'OPNsense 10.0.1.1' });
  await expect(fw).toContainText('getrennt');
  await fw.getByRole('button', { name: 'Zustand übernehmen' }).click();
  await expect(fw).toContainText('gestört');
  await fw.getByRole('button', { name: /übernehmen/ }).click();
  await expect(fw).toContainText('Der Plan stimmt.');

  await page.getByRole('navigation', { name: 'Bereiche' }).getByRole('button', { name: 'Dienste' }).click();
  await expect(page.getByRole('region', { name: 'pve9' })).toContainText('Webserver');
});

test('Container aus Docker einfügen', async ({ page }) => {
  await open(page);
  await expect(page.getByText('Noch keine Anbindung für diesen Kunden')).toBeVisible();
  await page.getByRole('button', { name: 'Container aus Docker' }).click();
  const box = page.getByRole('dialog');
  await box.getByLabel('Wo läuft Docker?').selectOption({ label: 'VM Anwendungen' });
  await box.getByLabel('Ausgabe').fill('CONTAINER ID');
  await expect(box.getByRole('alert')).toContainText('nicht die Ausgabe');
  await box.getByLabel('Ausgabe').fill('{"Names":"wiki-db","Image":"postgres:18-alpine","Ports":"5432/tcp","State":"running"}');
  await expect(box).toContainText('wiki-db neu (PostgreSQL 18)');
  await box.getByRole('button', { name: 'Eintragen' }).click();
  await page.getByRole('navigation', { name: 'Bereiche' }).getByRole('button', { name: 'Dienste' }).click();
  await expect(page.getByRole('button', { name: /wiki-db/ })).toBeVisible();
});

test('Ein eigener Computer lässt sich nicht anbinden', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Neue Anbindung' }).click();
  const box = page.getByRole('dialog');
  await box.getByLabel('Womit verbinden?').selectOption({ label: 'FortiGate' });
  await box.getByLabel('Adresse').fill('127.0.0.1');
  await box.getByLabel('API-Token').fill('x');
  await box.getByRole('button', { name: 'Verbinden' }).click();
  await expect(box.getByRole('alert')).toContainText('keinem Gerät');
});
