import {
  MAIN, besidePlan, deviceType, editSite, gatewaysOf, nextName, siteById, siteList, tunnelProblem, uid,
  type Site, type Tunnel, type Uplink,
} from '@infradesk/model';
import { useStore } from '../model/store';

const st = () => useStore.getState();

export function changeSite(id: string, patch: Partial<Site>, tag?: string) {
  st().update((d) => {
    const site = editSite(d, id);
    if (!site) return;
    Object.assign(site, patch);
    for (const k of Object.keys(patch) as (keyof Site)[]) if (site[k] === undefined) delete site[k];
  }, tag && `site-${tag}-${id}`);
}

export function addSite(at?: Partial<Site>) {
  const names = new Set(siteList(st().doc).map((s) => s.name));
  let n = 2;
  while (names.has(`Standort ${n}`)) n++;
  const site: Site = { id: uid('site'), name: `Standort ${n}`, networks: [], floor: 'Erdgeschoss', trunkY: 200, ...at };
  st().update((d) => void d.sites.push(site));
  if (!st().preview) st().select({ type: 'site', id: site.id });
}

/** Stellt eine kleine Firewall oder einen Router in den Plan des Standorts. */
export function addGateway(siteId: string, typeId: string) {
  const { doc, update, preview } = st();
  const name = nextName(doc, typeId);
  const itemId = uid('i');
  update((d) => {
    d.items.push({ id: itemId, ...(siteId !== MAIN && { siteId }), kind: 'gateway', name, w: 44, h: 30, rot: 0, ...besidePlan(d, siteId) });
    d.devices.push({ id: uid('d'), typeId, name, itemId });
  });
  if (!preview) st().say(`${name} steht jetzt auch im Raumplan. ${deviceType(typeId).units ? '' : 'Dort kannst du es verschieben.'}`.trim());
}

export function addUplink(siteId: string) {
  const { doc, update, preview, select } = st();
  const gateways = gatewaysOf(doc, siteId);
  const u: Uplink = { id: uid('up'), siteId, name: 'Internet', status: 'up', ...(gateways.length === 1 && { deviceId: gateways[0]!.id }) };
  update((d) => void d.uplinks.push(u));
  if (!preview) select({ type: 'uplink', id: u.id });
}

/** Verbindet zwei Firewalls oder Standorte. Hat ein Standort genau eine Firewall, endet der Tunnel dort. */
export function addTunnel(a: string, b: string) {
  const { doc, update, preview, select, say } = st();
  const [x, y] = [a, b].map((id) => {
    const own = siteById(doc, id) ? gatewaysOf(doc, id) : [];
    return own.length === 1 ? own[0]!.id : id;
  }) as [string, string];
  const problem = tunnelProblem(doc, x, y);
  if (problem) return say(problem);
  const t: Tunnel = { id: uid('tu'), a: x, b: y, type: 'ipsec', status: 'up' };
  update((d) => void d.tunnels.push(t));
  if (!preview) select({ type: 'tunnel', id: t.id });
}

export const openPlan = (siteId: string) => useStore.setState({ view: 'plan', siteId, selection: undefined, traced: undefined });
