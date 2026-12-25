import { isIP } from 'node:net';
import { normMac, type ConnectionKind, type Found, type FoundMachine, type FoundService, type FoundTunnel } from '@infradesk/model';
import { z } from 'zod';
import { DeviceError, type DeviceClient } from './device-client';
import { pool } from './network';

/** Liest nur. Kein Aufruf hier ändert etwas an einem Gerät. */

export interface Access {
  user: string;
  secret: string;
}
/** Der Controller verwaltet mehrere Standorte, vielleicht auch von anderen Kunden. */
export class ChooseSites extends Error {
  constructor(readonly names: string[]) {
    super('Dieser Controller verwaltet mehrere Standorte. Wähle, welche zu diesem Kunden gehören.');
  }
}
interface Context {
  /** Adresse, unter der das Gerät angebunden ist */
  host: string;
  sites: string[] | null;
}
type Reader = (c: DeviceClient, access: Access, context: Context) => Promise<Found>;

const text = z.string().optional().catch(undefined);
const list = <T extends z.ZodType>(item: T) => z.array(item).catch([]);
const ownIp = (host: string) => (isIP(host) ? host : undefined);
/** „v7.4.8“ und „25.7.1-amd64“ ohne Beiwerk */
const versionOf = (s?: string) => /\d+(?:\.\d+)+/.exec(s ?? '')?.[0];

/* ---------- Proxmox ---------- */

const pve = <T extends z.ZodType>(data: T) => z.object({ data });
const Config = pve(z.record(z.string(), z.unknown()));
const OS: Record<string, string> = { debian: 'debian', ubuntu: 'ubuntu', rhel: 'rhel', rocky: 'rocky-linux', almalinux: 'almalinux' };

const proxmox: Reader = async (c, { user, secret }, { host }) => {
  c.headers.authorization = `PVEAPIToken=${user}=${secret}`;
  const all = (
    await c.read(pve(z.array(z.object({ type: z.string(), node: text, name: text, vmid: z.number().optional(), status: text, template: z.union([z.number(), z.boolean()]).optional() }))), '/api2/json/cluster/resources')
  ).data;
  const nodes = all.filter((x) => x.type === 'node' && x.node);
  if (!nodes.length) throw new DeviceError('Der Token sieht keinen Server. Gib ihm und seinem Benutzer die Rolle PVEAuditor auf dem Pfad /.');
  const addresses = (await c.maybe(pve(z.array(z.object({ type: z.string(), name: text, ip: text }))), '/api2/json/cluster/status'))?.data ?? [];
  const notes: string[] = [];
  const machines = new Map<string, FoundMachine>();
  await pool(nodes, 4, async (n) => {
    const node = n.node!;
    const online = n.status === 'online';
    const info = online ? await c.maybe(pve(z.object({ pveversion: text })), `/api2/json/nodes/${encodeURIComponent(node)}/status`) : undefined;
    if (online && !info) notes.push(`${node}: Die Version ließ sich nicht lesen.`);
    const ip = addresses.find((a) => a.type === 'node' && a.name === node)?.ip ?? (nodes.length === 1 ? ownIp(host) : undefined);
    machines.set(node, { key: node, category: 'server', name: node, ip, online, services: [], system: { name: 'Proxmox VE', product: 'proxmox-ve', version: versionOf(info?.data.pveversion) } });
  });
  let silent = 0;
  await pool(all.filter((x) => (x.type === 'qemu' || x.type === 'lxc') && !x.template && x.node && x.vmid !== undefined), 8, async (x) => {
    const base = `/api2/json/nodes/${encodeURIComponent(x.node!)}/${x.type}/${x.vmid}`;
    const service: FoundService = { kind: x.type === 'lxc' ? 'container' : 'vm', name: x.name ?? `${x.vmid}`, running: x.status === 'running' };
    const config = (await c.maybe(Config, `${base}/config`))?.data ?? {};
    const nets = Object.entries(config).filter(([k, v]) => /^net\d+$/.test(k) && typeof v === 'string').map(([, v]) => v as string);
    const macs = nets.map((v) => normMac(/(?:[0-9a-f]{2}:){5}[0-9a-f]{2}/i.exec(v)?.[0]));
    if (x.type === 'lxc') {
      service.product = OS[String(config.ostype)];
      const fixed = nets.map((v) => /(?:^|,)ip=(\d+(?:\.\d+){3})/.exec(v)?.[1]).find(Boolean);
      const live = service.running && !fixed ? (await c.maybe(pve(list(z.object({ hwaddr: text, inet: text }))), `${base}/interfaces`))?.data : undefined;
      service.ip = fixed ?? live?.find((i) => macs.includes(normMac(i.hwaddr)) && i.inet)?.inet?.split('/')[0];
    } else if (service.running) {
      const agent = /^1|enabled=1/.test(String(config.agent ?? ''));
      const [os, net] = agent
        ? await Promise.all([
            c.maybe(pve(z.object({ result: z.object({ id: text, 'version-id': text }) })), `${base}/agent/get-osinfo`),
            c.maybe(pve(z.object({ result: list(z.object({ 'hardware-address': text, 'ip-addresses': list(z.object({ 'ip-address': z.string(), 'ip-address-type': z.string() })) })) })), `${base}/agent/network-get-interfaces`),
          ])
        : [];
      if (!os && !net) silent++;
      const found = os?.data.result;
      const version = found?.['version-id'];
      service.product = found?.id === 'mswindows' ? (Number(version) > 2000 ? 'windows-server' : undefined) : OS[found?.id ?? ''];
      if (service.product) service.version = version;
      service.ip = net?.data.result
        .filter((i) => macs.includes(normMac(i['hardware-address'])))
        .flatMap((i) => i['ip-addresses'])
        .find((a) => a['ip-address-type'] === 'ipv4' && !a['ip-address'].startsWith('169.254.'))?.['ip-address'];
    }
    machines.get(x.node!)?.services.push(service);
  });
  if (silent) notes.push(`${silent === 1 ? 'Eine laufende VM verrät' : `${silent} laufende VMs verraten`} weder IP-Adresse noch Betriebssystem. Dafür muss in der VM der QEMU Guest Agent laufen.`);
  for (const m of machines.values()) m.services.sort((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true }));
  return { machines: [...machines.values()].sort((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true })), tunnels: [], notes };
};

/* ---------- OPNsense ---------- */

const Rows = <T extends z.ZodType>(row: T) => z.object({ rows: z.array(row) });
const yes = (v: unknown) => v === true || ['1', 'true', 'yes'].includes(String(v).toLowerCase());

const opnsense: Reader = async (c, { user, secret }, { host }) => {
  c.headers.authorization = `Basic ${Buffer.from(`${user}:${secret}`).toString('base64')}`;
  /** Bis 25.1 schreibt OPNsense die Namen zusammen, danach mit Unterstrich. */
  const either = async <T extends z.ZodType>(schema: T, path: string, old: string) => (await c.maybe(schema, path)) ?? (await c.maybe(schema, old));
  const Info = z.object({ name: z.string(), versions: list(z.string()) });
  const info = await c.read(Info, '/api/diagnostics/system/system_information').catch((e: unknown) => {
    if (e instanceof DeviceError && (e.status === 401 || e.status === 403)) throw e;
    return c.read(Info, '/api/diagnostics/system/systemInformation');
  });
  const notes: string[] = [];
  const Phase1 = Rows(z.object({ name: text, phase1desc: text, connected: z.unknown(), 'remote-addrs': text, 'remote-host': text }));
  const ipsec = await either(Phase1, '/api/ipsec/sessions/search_phase1', '/api/ipsec/sessions/searchPhase1');
  if (!ipsec) notes.push('IPsec-Tunnel ließen sich nicht lesen. Fehlt das Recht „Status: IPsec“?');
  const wire = await c.maybe(Rows(z.object({ type: text, name: text, endpoint: text, 'peer-status': text, 'latest-handshake': z.coerce.number().optional().catch(undefined) })), '/api/wireguard/service/show');
  if (!wire) notes.push('WireGuard-Tunnel ließen sich nicht lesen. Fehlt das Recht „VPN: WireGuard: Status“?');
  const key = info.name;
  const tunnels: FoundTunnel[] = [
    ...(ipsec?.rows ?? []).map((r): FoundTunnel => {
      const remote = r['remote-host'] ?? r['remote-addrs'];
      return { machine: key, name: r.phase1desc || r.name || remote || 'IPsec', type: 'ipsec', up: yes(r.connected), remote: ownIp(remote ?? '') };
    }),
    ...(wire?.rows ?? []).filter((r) => r.type === 'peer').map((r): FoundTunnel => {
      // Ohne Datenverkehr meldet sich eine Gegenstelle nicht. Das heißt nicht, dass der Tunnel gestört ist.
      const recent = !!r['latest-handshake'] && Date.now() / 1000 - r['latest-handshake'] < 180;
      const remote = r.endpoint?.replace(/:\d+$/, '');
      return { machine: key, name: r.name || remote || 'WireGuard', type: 'wireguard', ...((r['peer-status'] === 'online' || recent) && { up: true }), remote: ownIp(remote ?? '') };
    }),
  ];
  const version = versionOf(info.versions.find((v) => /^opnsense/i.test(v)));
  return { machines: [{ key, category: 'firewall', name: info.name, ip: ownIp(host), online: true, services: [], system: { name: 'OPNsense', product: 'opnsense', version } }], tunnels, notes };
};

/* ---------- FortiGate ---------- */

const fortigate: Reader = async (c, { secret }, { host }) => {
  c.headers.authorization = `Bearer ${secret}`;
  const info = await c.read(z.object({ results: z.object({ hostname: text, model_name: text, model_number: text }), serial: text, version: text }), '/api/v2/monitor/system/status');
  const vpn = await c.maybe(
    z.object({ results: z.array(z.object({ name: z.string(), rgwy: text, parent: text, proxyid: list(z.object({ status: text })) })) }),
    '/api/v2/monitor/vpn/ipsec',
  );
  const key = info.serial ?? host;
  const all = vpn?.results ?? [];
  // Einwahl einzelner Rechner: die Vorlage und ihre Verbindungen sind keine Tunnel zwischen Standorten
  const parents = new Set(all.map((t) => t.parent).filter(Boolean));
  const tunnels = all
    .filter((t) => !t.parent && !parents.has(t.name))
    .map((t): FoundTunnel => ({ machine: key, name: t.name, type: 'ipsec', up: t.proxyid.some((p) => p.status === 'up'), remote: ownIp(t.rgwy ?? '') }));
  const { hostname, model_name, model_number } = info.results;
  return {
    machines: [{
      key, category: 'firewall', name: hostname ?? 'FortiGate', model: [model_name, model_number].filter(Boolean).join(' ') || undefined, ip: ownIp(host), serial: info.serial, online: true,
      services: [], system: { name: 'FortiOS', product: 'fortios', version: versionOf(info.version) },
    }],
    tunnels,
    notes: vpn ? [] : ['Die Tunnel ließen sich nicht lesen. Darf das Profil „VPN“ lesen?'],
  };
};

/* ---------- Omada ---------- */

const PAGE = 100;

const omada: Reader = async (c, { user, secret }, { sites: chosen }) => {
  const info = (await c.read(z.object({ result: z.object({ omadacId: z.string(), controllerVer: text }) }), '/api/info')).result;
  const Reply = z.object({ errorCode: z.number(), msg: text, result: z.unknown() });
  const ask = async (path: string, options?: Parameters<DeviceClient['read']>[2]) => {
    const r = await c.read(Reply, path, options).catch((e: unknown) => {
      if (e instanceof DeviceError && e.status === 404) throw new DeviceError(`Der Controller hat Version ${info.controllerVer ?? 'unbekannt'} und bietet keine Open API. Bitte aktualisiere ihn.`);
      throw e;
    });
    if (r.errorCode) throw new DeviceError(`Der Controller lehnt ab: ${r.msg?.slice(0, 200) ?? r.errorCode}`);
    return r.result;
  };
  const login = z.object({ accessToken: z.string() }).safeParse(
    await ask('/openapi/authorize/token?grant_type=client_credentials', { method: 'POST', body: { omadacId: info.omadacId, client_id: user, client_secret: secret } }),
  );
  if (!login.success) throw new DeviceError('Der Controller hat keinen Zugang ausgestellt. Ist die Anwendung auf „Client Credentials“ gestellt?');
  c.headers.authorization = `AccessToken=${login.data.accessToken}`;
  const base = `/openapi/v1/${encodeURIComponent(info.omadacId)}/sites`;
  const pages = async <T extends z.ZodType>(item: T, path: string) => {
    const out: z.infer<T>[] = [];
    for (let page = 1; page <= 100; page++) {
      const { data, totalRows } = z.object({ data: z.array(item), totalRows: z.number().optional() }).catch({ data: [], totalRows: 0 }).parse(await ask(`${path}?page=${page}&pageSize=${PAGE}`));
      out.push(...data);
      if (data.length < PAGE || out.length >= (totalRows ?? Infinity)) break;
    }
    return out;
  };
  const sites = await pages(z.object({ siteId: z.string(), name: z.string() }), base);
  if (sites.length > 1 && !sites.some((s) => chosen?.includes(s.name))) throw new ChooseSites(sites.map((s) => s.name));
  const machines: FoundMachine[] = [];
  for (const site of sites.length > 1 ? sites.filter((s) => chosen!.includes(s.name)) : sites)
    for (const d of await pages(z.object({ mac: z.string(), name: text, type: text, model: text, ip: text, sn: text, firmwareVersion: text, status: z.number().optional() }), `${base}/${encodeURIComponent(site.siteId)}/devices`)) {
      const category = { switch: 'switch', ap: 'ap', gateway: 'router' }[d.type ?? ''] as FoundMachine['category'] | undefined;
      if (category) machines.push({ key: d.mac, category, name: d.name || d.mac, model: d.model, ip: d.ip, mac: normMac(d.mac), serial: d.sn, firmware: d.firmwareVersion, services: [], online: d.status === 1 });
    }
  return { machines, tunnels: [], notes: machines.length ? [`Omada Controller ${info.controllerVer ?? ''}`.trim()] : ['Der Controller nennt keine Geräte. Darf die Anwendung diesen Standort sehen?'] };
};

export const READERS: Record<ConnectionKind, Reader> = { proxmox, opnsense, fortigate, omada };
