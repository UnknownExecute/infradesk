import { ConflictException, Inject, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { PORT_NAMES, isPrivateIp, networkHosts, type FoundHost } from '@infradesk/model';
import { Config } from './config';
import { Db } from './db';
import { ownNetworks, pool, type Network } from './network';
import { PlansService } from './plans.service';

export const NETWORK = Symbol('Network');

const HOSTS_AT_ONCE = 32;
/** Findet auch Geräte, die auf Ping nicht antworten */
const FIRST_PORTS = [22, 80, 443, 445, 3389];
const MORE_PORTS = Object.keys(PORT_NAMES).map(Number).filter((p) => !FIRST_PORTS.includes(p));

interface Job {
  tenantId: string;
  network: string;
  done: number;
  total: number;
  stop: boolean;
}

/** Sucht Geräte in einem Netz. Das Ergebnis ist nur eine Liste, der Plan bleibt unberührt. */
@Injectable()
export class ScanService {
  private job?: Job;
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(NETWORK) private readonly net: Network,
    @Inject(PlansService) private readonly plans: PlansService,
    @Inject(Config) private readonly config: Config,
  ) {}

  status(tenantId: string) {
    return this.db.tenant(tenantId, async (q) => {
      const hosts = await q<FoundHost>(
        `select key, ip, mac, name, ports, first_seen as "firstSeen", last_seen as "lastSeen", ignored,
           last_seen = (select max(finished_at) from scans) as current from scan_hosts order by last_seen desc, ip`,
      );
      const [last] = await q<{ network: string; at: string; error: string | null }>('select network, finished_at as at, error from scans order by finished_at desc limit 1');
      const job = this.job?.tenantId === tenantId ? this.job : undefined;
      return {
        running: job && { network: job.network, done: job.done, total: job.total },
        last: last ?? null,
        server: this.config.server,
        networks: this.config.server ? [] : ownNetworks(),
        hosts: hosts.map((h) => ({ ...h, mac: h.mac ?? undefined, name: h.name ?? undefined })),
      };
    });
  }

  async start(tenantId: string, network: string) {
    this.onlyLocal();
    const list = networkHosts(network);
    if (typeof list === 'string') throw new UnprocessableEntityException(list);
    if (this.job) throw new ConflictException('Es läuft schon ein Scan.');
    const job: Job = { tenantId, network: network.trim(), done: 0, total: list.length, stop: false };
    this.job = job;
    try {
      // Prüft auch, ob es den Kunden gibt
      await this.plans.version(tenantId);
    } catch (e) {
      this.job = undefined;
      throw e;
    }
    void this.run(job, list)
      .catch((e: unknown) => {
        console.error('Scan abgebrochen', e);
        return this.finish(job, [], 'Der Scan ist fehlgeschlagen.');
      })
      .catch((e: unknown) => console.error(e))
      .finally(() => (this.job = undefined));
    return { running: { network: job.network, done: 0, total: job.total } };
  }

  stop(tenantId: string) {
    if (this.job?.tenantId === tenantId) this.job.stop = true;
    return {};
  }

  ignore(tenantId: string, key: string, ignored: boolean) {
    return this.db.tenant(tenantId, async (q) => {
      await q('update scan_hosts set ignored = $2 where key = $1', [key, ignored]);
      return {};
    });
  }

  /** Welche Dienste mit IP-Adresse und Port gerade antworten */
  async services(tenantId: string): Promise<Record<string, boolean>> {
    this.onlyLocal();
    const { doc } = await this.plans.plan(tenantId);
    const list = doc.services.filter((s) => s.port && s.ip && isPrivateIp(s.ip));
    const out: Record<string, boolean> = {};
    await pool(list, HOSTS_AT_ONCE, async (s) => void (out[s.id] = (await this.net.port(s.ip!.trim(), s.port!, 2000)) === 'open'));
    return out;
  }

  /** Ein Server im Internet steht nicht im Netz des Kunden und soll sein eigenes nicht ausforschen. */
  private onlyLocal() {
    if (this.config.server) throw new ConflictException('Das geht nur, wenn InfraDesk auf einem Computer im Netz des Kunden läuft.');
  }

  private async run(job: Job, list: string[]) {
    const alive = new Map<string, Set<number>>();
    await pool(
      list,
      HOSTS_AT_ONCE,
      async (ip) => {
        const [ping, ...states] = await Promise.all([this.net.ping(ip), ...FIRST_PORTS.map((p) => this.net.port(ip, p))]);
        if (ping || states.some((s) => s !== 'silent')) alive.set(ip, new Set(FIRST_PORTS.filter((_, i) => states[i] === 'open')));
        job.done++;
      },
      () => job.stop,
    );
    // Wer weder auf Ping noch auf Ports antwortet, verrät sich im selben Netz über seine MAC-Adresse
    const inside = new Set(list);
    const macs = await this.net.neighbours();
    for (const ip of macs.keys()) if (inside.has(ip) && !alive.has(ip)) alive.set(ip, new Set());
    const found: Pick<FoundHost, 'ip' | 'mac' | 'name' | 'ports'>[] = [];
    await pool([...alive], HOSTS_AT_ONCE, async ([ip, ports]) => {
      const [name] = await Promise.all([this.net.name(ip), ...MORE_PORTS.map(async (p) => void ((await this.net.port(ip, p)) === 'open' && ports.add(p)))]);
      found.push({ ip, mac: macs.get(ip), name, ports: [...ports].sort((a, b) => a - b) });
    });
    await this.finish(job, found, job.stop ? 'Der Scan wurde vorzeitig beendet.' : null);
  }

  private finish(job: Job, found: Pick<FoundHost, 'ip' | 'mac' | 'name' | 'ports'>[], error: string | null) {
    return this.db.tenant(job.tenantId, async (q) => {
      for (const h of found) {
        // Früher ohne MAC-Adresse gefunden: jetzt ist es derselbe Eintrag mit besserem Schlüssel
        if (h.mac) await q('delete from scan_hosts where key = $1', [h.ip]);
        await q(
          `insert into scan_hosts (tenant_id, key, ip, mac, name, ports) values ($1, $2, $3, $4, $5, $6)
           on conflict (tenant_id, key) do update set ip = excluded.ip, mac = excluded.mac, name = coalesce(excluded.name, scan_hosts.name), ports = excluded.ports, last_seen = now()`,
          [job.tenantId, h.mac ?? h.ip, h.ip, h.mac ?? null, h.name ?? null, JSON.stringify(h.ports)],
        );
      }
      await q('insert into scans (tenant_id, network, found, error) values ($1, $2, $3, $4)', [job.tenantId, job.network, found.length, error]);
    });
  }
}
