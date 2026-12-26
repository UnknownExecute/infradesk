import { CONNECTION_KINDS, PORT_NAMES, isPrivateIp, networkHosts, type ConnectionKind, type Found } from '@infradesk/model';
import { z } from 'zod';
import { certificate, DeviceClient, DeviceError } from './device-client';
import { pool, type Network } from './network';
import { ChooseSites, READERS } from './readers';

/**
 * Arbeiten im Netz des Kunden. Sie laufen entweder hier oder im Programm beim Kunden (agent.ts).
 * Alle lesen nur. Mehr als das hier kann auch das Programm beim Kunden nicht.
 */

const host = z.string().min(1).max(253);
const port = z.number().int().min(1).max(65535);
const kind = z.enum(CONNECTION_KINDS as [ConnectionKind, ...ConnectionKind[]]);

export const Job = z.discriminatedUnion('do', [
  z.object({ do: z.literal('scan'), network: z.string().max(40) }),
  z.object({ do: z.literal('certificate'), host, port }),
  z.object({ do: z.literal('read'), kind, host, port, fingerprint: z.string().nullable(), sites: z.array(z.string()).nullable(), access: z.object({ user: z.string(), secret: z.string() }) }),
  z.object({ do: z.literal('ports'), list: z.array(z.object({ id: z.string(), ip: z.string(), port })).max(5000) }),
]);
export type Job = z.infer<typeof Job>;

const text = z.string().max(2000);
const few = z.string().max(300);
const Host = z.object({ ip: few, mac: few.optional(), name: few.optional(), ports: z.array(port).max(200) });
export type ScanHost = z.infer<typeof Host>;
const FoundService = z.object({ kind: z.enum(['vm', 'container']), name: few, product: few.optional(), version: few.optional(), ip: few.optional(), port: port.optional(), running: z.boolean() });
const FoundSchema = z.object({
  machines: z.array(z.object({
    key: few, category: z.enum(['server', 'firewall', 'router', 'switch', 'ap']), name: few, model: few.optional(), ip: few.optional(), mac: few.optional(), serial: few.optional(), firmware: few.optional(),
    system: z.object({ name: few, product: few, version: few.optional() }).optional(), services: z.array(FoundService).max(5000), online: z.boolean(),
  })).max(5000),
  tunnels: z.array(z.object({ machine: few, name: few, type: z.enum(['ipsec', 'wireguard', 'openvpn', 'sdwan', 'line', 'other']), up: z.boolean().optional(), remote: few.optional() })).max(5000),
  notes: z.array(text).max(200),
}) satisfies z.ZodType<Found>;

/** Was zurückkommt. Der Dienst prüft damit auch, was ihm ein Programm von außen schickt. */
export const RESULTS = {
  scan: z.object({ hosts: z.array(Host).max(1024) }),
  certificate: z.object({ trusted: z.boolean(), fingerprint: few }),
  read: z.object({ found: FoundSchema.optional(), error: text.optional(), choices: z.array(few).max(1000).optional() }),
  ports: z.object({ open: z.array(z.string()).max(5000) }),
};
export type Result<K extends Job['do']> = z.infer<(typeof RESULTS)[K]>;

/** Meldet den Fortschritt. Liefert true, wenn abgebrochen werden soll. */
export type Progress = (p: { done: number; total: number }) => boolean;

const AT_ONCE = 32;
const READ_LIMIT = 90_000;
/** Findet auch Geräte, die auf Ping nicht antworten */
const FIRST_PORTS = [22, 80, 443, 445, 3389];
const MORE_PORTS = Object.keys(PORT_NAMES).map(Number).filter((p) => !FIRST_PORTS.includes(p));

async function scan(net: Network, network: string, progress: Progress): Promise<ScanHost[]> {
  const list = networkHosts(network);
  if (typeof list === 'string') throw new DeviceError(list);
  const alive = new Map<string, Set<number>>();
  let done = 0;
  let stopped = false;
  const total = list.length;
  await pool(
    list,
    AT_ONCE,
    async (ip) => {
      const [ping, ...states] = await Promise.all([net.ping(ip), ...FIRST_PORTS.map((p) => net.port(ip, p))]);
      if (ping || states.some((s) => s !== 'silent')) alive.set(ip, new Set(FIRST_PORTS.filter((_, i) => states[i] === 'open')));
      stopped = progress({ done: ++done, total }) || stopped;
    },
    () => stopped,
  );
  // Wer weder auf Ping noch auf Ports antwortet, verrät sich im selben Netz über seine MAC-Adresse
  const inside = new Set(list);
  const macs = await net.neighbours();
  for (const ip of macs.keys()) if (inside.has(ip) && !alive.has(ip)) alive.set(ip, new Set());
  const found: ScanHost[] = [];
  await pool([...alive], AT_ONCE, async ([ip, ports]) => {
    const [name] = await Promise.all([net.name(ip), ...MORE_PORTS.map(async (p) => void ((await net.port(ip, p)) === 'open' && ports.add(p)))]);
    found.push({ ip, mac: macs.get(ip), name: name?.slice(0, 300), ports: [...ports].sort((a, b) => a - b) });
    progress({ done, total });
  });
  return found;
}

const resolve = async (net: Network, name: string) => {
  try {
    return await net.resolve(name);
  } catch (e) {
    throw new DeviceError((e as Error).message);
  }
};

async function read(net: Network, job: Extract<Job, { do: 'read' }>): Promise<Result<'read'>> {
  try {
    const target = { host: job.host, port: job.port, fingerprint: job.fingerprint, ip: await resolve(net, job.host) };
    return { found: await READERS[job.kind](new DeviceClient(target, AbortSignal.timeout(READ_LIMIT)), job.access, { host: job.host, sites: job.sites }) };
  } catch (e) {
    if (e instanceof ChooseSites) return { error: e.message, choices: e.names };
    if (e instanceof DeviceError) return { error: e.message };
    console.error('Abrufen fehlgeschlagen', e);
    return { error: 'Das Abrufen ist fehlgeschlagen.' };
  }
}

async function run(net: Network, job: Job, progress: Progress): Promise<Result<Job['do']>> {
  switch (job.do) {
    case 'scan':
      return { hosts: await scan(net, job.network, progress) };
    case 'certificate':
      return certificate({ host: job.host, port: job.port, ip: await resolve(net, job.host) });
    case 'read':
      return read(net, job);
    case 'ports': {
      const open: string[] = [];
      await pool(job.list.filter((s) => isPrivateIp(s.ip)), AT_ONCE, async (s) => void ((await net.port(s.ip, s.port, 2000)) === 'open' && open.push(s.id)));
      return { open };
    }
  }
}

/** Wirft `DeviceError` mit einem Satz für den Benutzer. */
export const perform = <J extends Job>(net: Network, job: J, progress: Progress = () => false) => run(net, job, progress) as Promise<Result<J['do']>>;
