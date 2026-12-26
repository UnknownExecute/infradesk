import { ConflictException, Inject, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { isPrivateIp, networkHosts, type FoundHost } from '@infradesk/model';
import { AgentsService } from './agents.service';
import { Config } from './config';
import { Db } from './db';
import { DeviceError } from './device-client';
import { ownNetworks, type Network } from './network';
import { perform, type ScanHost } from './jobs';
import { PlansService } from './plans.service';

export const NETWORK = Symbol('Network');

interface Job {
  tenantId: string;
  network: string;
  /** Programm beim Kunden, sonst sucht dieser Computer selbst */
  agentId?: string;
  done: number;
  total: number;
  stop: boolean;
}

/** Sucht Geräte in einem Netz. Das Ergebnis ist nur eine Liste, der Plan bleibt unberührt. */
@Injectable()
export class ScanService {
  private readonly jobs = new Map<string, Job>();
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(NETWORK) private readonly net: Network,
    @Inject(PlansService) private readonly plans: PlansService,
    @Inject(Config) private readonly config: Config,
    @Inject(AgentsService) private readonly agents: AgentsService,
  ) {}

  status(tenantId: string) {
    return this.db.tenant(tenantId, async (q) => {
      const hosts = await q<FoundHost>(
        `select key, ip, mac, name, ports, first_seen as "firstSeen", last_seen as "lastSeen", ignored,
           last_seen = (select max(finished_at) from scans) as current from scan_hosts order by last_seen desc, ip`,
      );
      const [last] = await q<{ network: string; at: string; error: string | null }>('select network, finished_at as at, error from scans order by finished_at desc limit 1');
      const job = this.jobs.get(tenantId);
      return {
        running: job && { network: job.network, done: job.done, total: job.total },
        last: last ?? null,
        server: this.config.server,
        networks: this.config.server ? [] : ownNetworks(),
        hosts: hosts.map((h) => ({ ...h, mac: h.mac ?? undefined, name: h.name ?? undefined })),
      };
    });
  }

  async start(tenantId: string, network: string, agentId?: string) {
    if (agentId) await this.agents.mustBeOnline(tenantId, agentId);
    else this.onlyLocal();
    const list = networkHosts(network);
    if (typeof list === 'string') throw new UnprocessableEntityException(list);
    if (this.jobs.has(tenantId)) throw new ConflictException('Es läuft schon ein Scan.');
    const job: Job = { tenantId, network: network.trim(), agentId, done: 0, total: list.length, stop: false };
    this.jobs.set(tenantId, job);
    try {
      // Prüft auch, ob es den Kunden gibt
      await this.plans.version(tenantId);
    } catch (e) {
      this.jobs.delete(tenantId);
      throw e;
    }
    void this.run(job)
      .catch((e: unknown) => {
        if (!(e instanceof DeviceError)) console.error('Scan abgebrochen', e);
        return this.finish(job, [], e instanceof DeviceError ? e.message : 'Der Scan ist fehlgeschlagen.');
      })
      .catch((e: unknown) => console.error(e))
      .finally(() => this.jobs.delete(tenantId));
    return { running: { network: job.network, done: 0, total: job.total } };
  }

  stop(tenantId: string) {
    const job = this.jobs.get(tenantId);
    if (job) job.stop = true;
    return {};
  }

  ignore(tenantId: string, key: string, ignored: boolean) {
    return this.db.tenant(tenantId, async (q) => {
      await q('update scan_hosts set ignored = $2 where key = $1', [key, ignored]);
      return {};
    });
  }

  /** Welche Dienste mit IP-Adresse und Port gerade antworten. Bei mehreren Programmen reicht es, wenn eines den Dienst erreicht. */
  async services(tenantId: string): Promise<Record<string, boolean>> {
    const agents = await this.agents.online(tenantId);
    if (!agents.length) this.onlyLocal();
    const { doc } = await this.plans.plan(tenantId);
    const list = doc.services.filter((s) => s.port && s.ip && isPrivateIp(s.ip.trim())).map((s) => ({ id: s.id, ip: s.ip!.trim(), port: s.port! }));
    if (!list.length) return {};
    const results = agents.length ? await Promise.allSettled(agents.map((a) => this.agents.ask(a.id, { do: 'ports', list }))) : [{ status: 'fulfilled' as const, value: await perform(this.net, { do: 'ports', list }) }];
    const good = results.flatMap((r) => (r.status === 'fulfilled' ? [new Set(r.value.open)] : []));
    if (!good.length) throw new ConflictException('Das Programm beim Kunden hat nicht geantwortet.');
    return Object.fromEntries(list.map((s) => [s.id, good.some((open) => open.has(s.id))]));
  }

  /** Ein Server im Internet steht nicht im Netz des Kunden und soll sein eigenes nicht ausforschen. */
  private onlyLocal() {
    if (this.config.server) throw new ConflictException('Dafür muss im Netz des Kunden das Programm von InfraDesk laufen, siehe „Anbindungen“.');
  }

  private async run(job: Job) {
    const progress = (p: Pick<Job, 'done' | 'total'>) => {
      Object.assign(job, p);
      return job.stop;
    };
    const work = { do: 'scan', network: job.network } as const;
    const { hosts } = job.agentId ? await this.agents.ask(job.agentId, work, progress) : await perform(this.net, work, progress);
    await this.finish(job, hosts, job.stop ? 'Der Scan wurde vorzeitig beendet.' : null);
  }

  private finish(job: Job, found: ScanHost[], error: string | null) {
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
