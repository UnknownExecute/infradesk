import { randomUUID } from 'node:crypto';
import { ConflictException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { CONNECTIONS, FAILURES, markStopped, type ConnectionKind, type Found } from '@infradesk/model';
import { AgentsService } from './agents.service';
import { AuthService, type User } from './auth.service';
import { Db } from './db';
import { DeviceError } from './device-client';
import { perform, type Job, type Result } from './jobs';
import type { Network } from './network';
import type { Access } from './readers';
import { NETWORK } from './scan.service';
import { Vault } from './vault';

export interface Connection {
  id: string;
  kind: ConnectionKind;
  host: string;
  port: number;
  /** Gewählte Standorte eines Omada Controllers */
  sites: string[] | null;
  /** Standorte, aus denen noch zu wählen ist */
  choices: string[] | null;
  found: Found | null;
  fetchedAt: string | null;
  error: string | null;
  /** Programm beim Kunden, das abruft. Ohne fragt InfraDesk selbst. */
  agentId: string | null;
  /** Minuten zwischen zwei Abrufen, 0 heißt nur auf Knopfdruck */
  every: number;
  /** Fehlschläge in Folge */
  failures: number;
}
type Row = Connection & { access: string; fingerprint: string | null };
const FIELDS = 'id, kind, host, port, sites, choices, found, fetched_at as "fetchedAt", error, agent_id as "agentId", every, failures';

/** Liest „10.0.1.5“, „fw.firma.at:4443“ oder eine kopierte Webadresse. */
export function parseAddress(kind: ConnectionKind, input: string): { host: string; port: number } {
  const text = input.trim();
  const url = URL.canParse(text) && /^\w+:\/\//.test(text) ? new URL(text) : URL.canParse(`https://${text}`) ? new URL(`https://${text}`) : undefined;
  if (!url?.hostname || url.protocol !== 'https:' || url.username || url.password) throw new UnprocessableEntityException('Gib die Adresse so an: 10.0.1.5 oder https://firewall.firma.at');
  // URL lässt 443 weg, weil es bei https der Normalfall ist
  const typed = /^(?:https:\/\/)?[^/]*:443(?:\/|$)/.test(text);
  return { host: url.hostname.replace(/^\[|\]$/g, ''), port: url.port ? Number(url.port) : typed ? 443 : CONNECTIONS[kind].port };
}

/** Holt auf Knopfdruck oder regelmäßig, was Geräte über sich sagen. Das Ergebnis ist nur eine Liste, der Plan bleibt unberührt. */
@Injectable()
export class ConnectionsService {
  private readonly busy = new Set<string>();
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(NETWORK) private readonly net: Network,
    @Inject(Vault) private readonly vault: Vault,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(AgentsService) private readonly agents: AgentsService,
  ) {}

  list(tenantId: string) {
    return this.db.tenant(tenantId, async (q) => ({ ready: this.vault.ready, connections: await q<Connection>(`select ${FIELDS} from connections order by created_at`) }));
  }

  /** Zeigt das Zertifikat, bevor ein Zugang verschickt wird. */
  async check(tenantId: string, kind: ConnectionKind, address: string, agent?: string) {
    const target = parseAddress(kind, address);
    if (agent) await this.agents.mustBeOnline(tenantId, agent);
    try {
      return { ...target, ...(await this.perform({ do: 'certificate', ...target }, agent)) };
    } catch (e) {
      throw e instanceof DeviceError ? new UnprocessableEntityException(e.message) : e;
    }
  }

  async create(user: User, tenantId: string, input: { kind: ConnectionKind; address: string; fingerprint?: string; agent?: string; every: number } & Access) {
    if (!this.vault.ready) throw new ConflictException('Zuerst muss auf dem Server INFRADESK_SECRET gesetzt werden, siehe Anleitung.');
    const { host, port } = parseAddress(input.kind, input.address);
    if (input.agent) await this.agents.mustBeOnline(tenantId, input.agent);
    const id = randomUUID();
    const access = this.vault.seal(JSON.stringify({ user: input.user, secret: input.secret } satisfies Access), this.place(tenantId, id, host, port));
    const added = await this.db.tenant(tenantId, (q) =>
      q('insert into connections (id, tenant_id, kind, host, port, fingerprint, access, agent_id, every) select $1, id, $3, $4, $5, $6, $7, $8, $9 from tenants where id = $2 returning id', [id, tenantId, input.kind, host, port, input.fingerprint ?? null, access, input.agent ?? null, input.every]),
    );
    if (!added.length) throw new NotFoundException('Diesen Kunden gibt es nicht.');
    await this.auth.record(user, `Anbindung an ${CONNECTIONS[input.kind].label} ${host} angelegt`);
    return this.fetch(tenantId, id);
  }

  async chooseSites(tenantId: string, id: string, sites: string[]) {
    await this.db.tenant(tenantId, (q) => q('update connections set sites = $2 where id = $1', [id, JSON.stringify(sites)]));
    return this.fetch(tenantId, id);
  }

  async setEvery(tenantId: string, id: string, every: number) {
    const [saved] = await this.db.tenant(tenantId, (q) => q<Connection>(`update connections set every = $2 where id = $1 returning ${FIELDS}`, [id, every]));
    if (!saved) throw new NotFoundException('Diese Anbindung gibt es nicht.');
    return saved;
  }

  /** Was jetzt an der Reihe ist. Nach dem ersten Fehlschlag kommt der nächste Versuch früher, damit eine Störung bald feststeht. */
  async due(tenantId: string): Promise<string[]> {
    if (!this.vault.ready) return [];
    const online = new Set((await this.agents.online(tenantId)).map((a) => a.id));
    const rows = await this.db.tenant(tenantId, (q) =>
      q<{ id: string; agentId: string | null }>(
        `select id, agent_id as "agentId" from connections where every > 0 and choices is null
           and (tried_at is null or tried_at <= now() - make_interval(mins => case when failures between 1 and ${FAILURES - 1} then least(every, 2) else every end))`,
      ),
    );
    // Ist das Programm nicht da, gibt es dafür schon eine eigene Warnung
    return rows.filter((r) => (!r.agentId || online.has(r.agentId)) && !this.busy.has(r.id)).map((r) => r.id);
  }

  async remove(user: User, tenantId: string, id: string) {
    const [gone] = await this.db.tenant(tenantId, (q) => q<Pick<Connection, 'kind' | 'host'>>('delete from connections where id = $1 returning kind, host', [id]));
    if (!gone) throw new NotFoundException('Diese Anbindung gibt es nicht.');
    await this.auth.record(user, `Anbindung an ${CONNECTIONS[gone.kind].label} ${gone.host} entfernt`);
    return {};
  }

  async fetch(tenantId: string, id: string): Promise<Connection> {
    const [row] = await this.db.tenant(tenantId, (q) => q<Row>(`select ${FIELDS}, access, fingerprint from connections where id = $1`, [id]));
    if (!row) throw new NotFoundException('Diese Anbindung gibt es nicht.');
    if (row.agentId) await this.agents.mustBeOnline(tenantId, row.agentId);
    if (this.busy.has(id)) throw new ConflictException('Diese Anbindung wird gerade abgerufen.');
    this.busy.add(id);
    try {
      const result = await this.run(tenantId, row);
      if (result.found) markStopped(result.found, row.found);
      const [saved] = await this.db.tenant(tenantId, (q) =>
        // Nach einem Fehler bleibt sichtbar, was zuletzt gefunden wurde
        q<Connection>(
          `update connections set found = coalesce($2, found), fetched_at = case when $2::jsonb is null then fetched_at else now() end, error = $3, choices = $4,
             tried_at = now(), failures = case when $3::text is null then 0 else failures + 1 end where id = $1 returning ${FIELDS}`,
          [id, result.found ? JSON.stringify(result.found) : null, result.error ?? null, result.choices ? JSON.stringify(result.choices) : null],
        ),
      );
      if (!saved) throw new NotFoundException('Diese Anbindung wurde inzwischen entfernt.');
      return saved;
    } finally {
      this.busy.delete(id);
    }
  }

  private async run(tenantId: string, row: Row): Promise<Result<'read'>> {
    const { host, port, fingerprint } = row;
    const open = this.vault.ready ? this.vault.open(row.access, this.place(tenantId, row.id, host, port)) : undefined;
    if (!open) return { error: 'Der gespeicherte Zugang lässt sich nicht mehr entschlüsseln. Entferne die Anbindung und lege sie neu an.' };
    try {
      return await this.perform({ do: 'read', kind: row.kind, host, port, fingerprint, sites: row.sites, access: JSON.parse(open) as Access }, row.agentId);
    } catch (e) {
      if (e instanceof DeviceError) return { error: e.message };
      throw e;
    }
  }

  private perform<J extends Job>(job: J, agent?: string | null) {
    return agent ? this.agents.ask(agent, job) : perform(this.net, job);
  }
  /** Ein Zugang gilt nur für diesen Kunden und genau diese Adresse. */
  private place(tenantId: string, id: string, host: string, port: number) {
    return [tenantId, id, host, port].join(' ');
  }
}
