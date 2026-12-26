import { execFile } from 'node:child_process';
import { lookup, reverse } from 'node:dns/promises';
import { readFile } from 'node:fs/promises';
import { BlockList, Socket } from 'node:net';
import { networkInterfaces } from 'node:os';
import { isPrivateIp, normMac } from '@infradesk/model';

/** Zugriffe aufs Netz. Nur mit dem, was Windows, Linux und macOS mitbringen. */
export interface Network {
  /** Antwortet die Adresse auf einen Ping? */
  ping(ip: string): Promise<boolean>;
  /** 'closed' heißt: Das Gerät ist da, bietet hier aber nichts an. */
  port(ip: string, port: number, timeout?: number): Promise<'open' | 'closed' | 'silent'>;
  /** MAC-Adressen, die dieser Computer gerade kennt */
  neighbours(): Promise<Map<string, string>>;
  name(ip: string): Promise<string | undefined>;
  /** Adresse eines Geräts, mit dem sich InfraDesk verbinden darf. Wirft mit einem Satz, wenn das nicht geht. */
  resolve(host: string): Promise<string>;
}

const WINDOWS = process.platform === 'win32';

const run = (command: string, args: string[], timeout: number) =>
  new Promise<string>((done) => execFile(command, args, { timeout, windowsHide: true }, (_, stdout) => done(String(stdout))));

/** Liest `arp -a` von Windows und macOS sowie /proc/net/arp von Linux. */
export function parseNeighbours(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const ip = /(?<![\d.])(\d{1,3}(?:\.\d{1,3}){3})(?![\d.])/.exec(line)?.[1];
    const raw = /(?<![0-9a-f:-])([0-9a-f]{1,2}(?:[:-][0-9a-f]{1,2}){5})(?![0-9a-f:-])/i.exec(line)?.[1];
    // macOS lässt führende Nullen weg
    const mac = normMac(raw?.split(/[:-]/).map((x) => x.padStart(2, '0')).join(':'));
    // Multicast ist kein Gerät
    if (ip && mac && !(Number.parseInt(mac.slice(0, 2), 16) & 1)) out.set(ip, mac);
  }
  return out;
}

/** Der eigene Computer und Adressen ohne festes Gerät. Dort hat eine Anbindung nichts zu suchen. */
const blocked = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['127.0.0.0', 8], ['169.254.0.0', 16], ['224.0.0.0', 3]] as const) blocked.addSubnet(net, bits);
for (const [net, bits] of [['::', 127], ['fe80::', 10], ['ff00::', 8]] as const) blocked.addSubnet(net, bits, 'ipv6');
export const mayConnect = (ip: string) => {
  const plain = ip.replace(/^::ffff:(?=\d+\.)/i, '');
  return !blocked.check(plain, plain.includes(':') ? 'ipv6' : 'ipv4');
};

export const realNetwork: Network = {
  resolve: async (host) => {
    const found = await lookup(host).catch(() => undefined);
    if (!found) throw new Error(`„${host}“ ist im Netz nicht bekannt.`);
    if (!mayConnect(found.address)) throw new Error('Diese Adresse gehört zu keinem Gerät im Netz.');
    return found.address;
  },
  // Windows meldet auch „Zielhost nicht erreichbar“ als Erfolg, nur echte Antworten nennen eine TTL
  ping: async (ip) => /ttl[=:]/i.test(await run('ping', WINDOWS ? ['-n', '1', '-w', '900', ip] : ['-c', '1', '-W', process.platform === 'darwin' ? '900' : '1', ip], 4000)),
  port: (ip, port, timeout = 800) =>
    new Promise((done) => {
      const socket = new Socket();
      const end = (state: 'open' | 'closed' | 'silent') => (socket.destroy(), done(state));
      socket.setTimeout(timeout, () => end('silent'));
      socket.once('connect', () => end('open'));
      socket.once('error', (e: NodeJS.ErrnoException) => end(e.code === 'ECONNREFUSED' ? 'closed' : 'silent'));
      socket.connect(port, ip);
    }),
  neighbours: async () => parseNeighbours(process.platform === 'linux' ? await readFile('/proc/net/arp', 'utf8').catch(() => '') : await run('arp', ['-a'], 8000)),
  name: async (ip) => {
    const names = await Promise.race([reverse(ip).catch(() => []), new Promise<string[]>((r) => setTimeout(r, 2500, []))]);
    return names[0];
  },
};

/** Private Netze, in denen dieser Computer steht, als Vorschlag für den Scan */
export const ownNetworks = () => [
  ...new Set(
    Object.entries(networkInterfaces())
      // Netze von Docker gibt es nur in diesem Computer
      .flatMap(([name, list]) => (/^(docker|br-|veth)/.test(name) ? [] : list))
      .filter((a) => a && a.family === 'IPv4' && !a.internal && isPrivateIp(a.address))
      .map((a) => {
        const bits = Math.max(24, Number(a!.cidr?.split('/')[1] ?? 24));
        return bits === 24 ? `${a!.address.replace(/\.\d+$/, '.0')}/24` : `${a!.address}/${bits}`;
      }),
  ),
];

/** Führt `work` für alle aus, höchstens `limit` gleichzeitig. */
export async function pool<T>(list: T[], limit: number, work: (item: T) => Promise<void>, stopped = () => false) {
  const queue = list.values();
  await Promise.all(
    Array.from({ length: limit }, async () => {
      for (const item of queue) {
        if (stopped()) return;
        await work(item);
      }
    }),
  );
}
