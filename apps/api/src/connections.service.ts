import { randomUUID } from 'node:crypto';
import { ConflictException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { CONNECTIONS, type ConnectionKind, type Found } from '@infradesk/model';
import { AuthService, type User } from './auth.service';
import { Db } from './db';
import { certificate, DeviceClient, DeviceError, type Target } from './device-client';
import type { Network } from './network';
import { ChooseSites, READERS, type Access } from './readers';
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
}
const FIELDS = 'id, kind, host, port, sites, choices, found, fetched_at as "fetchedAt", error';
const LIMIT = 90_000;

/** Liest „10.0.1.5“, „fw.firma.at:4443“ oder eine kopierte Webadresse. */
export function parseAddress(kind: ConnectionKind, input: string): { host: string; port: number } {
  const text = input.trim();
  const url = URL.canParse(text) && /^\w+:\/\//.test(text) ? new URL(text) : URL.canParse(`https://${text}`) ? new URL(`https://${text}`) : undefined;
  if (!url?.hostname || url.protocol !== 'https:' || url.username || url.password) throw new UnprocessableEntityException('Gib die Adresse so an: 10.0.1.5 oder https://firewall.firma.at');
  // URL lässt 443 weg, weil es bei https der Normalfall ist
  const typed = /^(?:https:\/\/)?[^/]*:443(?:\/|$)/.test(text);
  return { host: url.hostname.replace(/^\[|\]$/g, ''), port: url.port ? Number(url.port) : typed ? 443 : CONNECTIONS[kind].port };
}

/** Holt auf Knopfdruck, was Geräte über sich sagen. Das Ergebnis ist nur eine Liste, der Plan bleibt unberührt. */
@Injectable()
export class ConnectionsService {
  private readonly busy = new Set<string>();
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(NETWORK) private readonly net: Network,
    @Inject(Vault) private readonly vault: Vault,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  list(tenantId: string) {
    return this.db.tenant(tenantId, async (q) => ({ ready: this.vault.ready, connections: await q<Connection>(`select ${FIELDS} from connections order by created_at`) }));
  }

  /** Zeigt das Zertifikat, bevor ein Zugang verschickt wird. */
  async check(kind: ConnectionKind, address: string) {
    const target = parseAddress(kind, address);
    return this.shown(async () => ({ ...target, ...(await certificate({ ...target, ip: await this.resolve(target.host) })) }));
  }

  async create(user: User, tenantId: string, input: { kind: ConnectionKind; address: string; fingerprint?: string } & Access) {
    if (!this.vault.ready) throw new ConflictException('Zuerst muss auf dem Server INFRADESK_SECRET gesetzt werden, siehe Anleitung.');
    const { host, port } = parseAddress(input.kind, input.address);
    const id = randomUUID();
    const access = this.vault.seal(JSON.stringify({ user: input.user, secret: input.secret } satisfies Access), this.place(tenantId, id, host, port));
    const added = await this.db.tenant(tenantId, (q) =>
      q('insert into connections (id, tenant_id, kind, host, port, fingerprint, access) select $1, id, $3, $4, $5, $6, $7 from tenants where id = $2 returning id', [id, tenantId, input.kind, host, port, input.fingerprint ?? null, access]),
    );
    if (!added.length) throw new NotFoundException('Diesen Kunden gibt es nicht.');
    await this.auth.record(user, `Anbindung an ${CONNECTIONS[input.kind].label} ${host} angelegt`);
    return this.fetch(tenantId, id);
  }

  async chooseSites(tenantId: string, id: string, sites: string[]) {
    await this.db.tenant(tenantId, (q) => q('update connections set sites = $2 where id = $1', [id, JSON.stringify(sites)]));
    return this.fetch(tenantId, id);
  }

  async remove(user: User, tenantId: string, id: string) {
    const [gone] = await this.db.tenant(tenantId, (q) => q<Pick<Connection, 'kind' | 'host'>>('delete from connections where id = $1 returning kind, host', [id]));
    if (!gone) throw new NotFoundException('Diese Anbindung gibt es nicht.');
    await this.auth.record(user, `Anbindung an ${CONNECTIONS[gone.kind].label} ${gone.host} entfernt`);
    return {};
  }

  async fetch(tenantId: string, id: string): Promise<Connection> {
    const [row] = await this.db.tenant(tenantId, (q) => q<Connection & { access: string; fingerprint: string | null }>(`select ${FIELDS}, access, fingerprint from connections where id = $1`, [id]));
    if (!row) throw new NotFoundException('Diese Anbindung gibt es nicht.');
    if (this.busy.has(id)) throw new ConflictException('Diese Anbindung wird gerade abgerufen.');
    this.busy.add(id);
    try {
      const result = await this.run(tenantId, row);
      const [saved] = await this.db.tenant(tenantId, (q) =>
        // Nach einem Fehler bleibt sichtbar, was zuletzt gefunden wurde
        q<Connection>(
          `update connections set found = coalesce($2, found), fetched_at = case when $2::jsonb is null then fetched_at else now() end, error = $3, choices = $4 where id = $1 returning ${FIELDS}`,
          [id, result.found ? JSON.stringify(result.found) : null, result.error ?? null, result.choices ? JSON.stringify(result.choices) : null],
        ),
      );
      if (!saved) throw new NotFoundException('Diese Anbindung wurde inzwischen entfernt.');
      return saved;
    } finally {
      this.busy.delete(id);
    }
  }

  private async run(tenantId: string, row: Connection & { access: string; fingerprint: string | null }): Promise<{ found?: Found; error?: string; choices?: string[] }> {
    const { host, port, fingerprint } = row;
    const open = this.vault.ready ? this.vault.open(row.access, this.place(tenantId, row.id, host, port)) : undefined;
    if (!open) return { error: 'Der gespeicherte Zugang lässt sich nicht mehr entschlüsseln. Entferne die Anbindung und lege sie neu an.' };
    try {
      const target: Target = { host, port, fingerprint, ip: await this.resolve(host) };
      return { found: await READERS[row.kind](new DeviceClient(target, AbortSignal.timeout(LIMIT)), JSON.parse(open) as Access, { host, sites: row.sites }) };
    } catch (e) {
      if (e instanceof ChooseSites) return { error: e.message, choices: e.names };
      if (e instanceof DeviceError) return { error: e.message };
      console.error('Anbindung fehlgeschlagen', e);
      return { error: 'Das Abrufen ist fehlgeschlagen.' };
    }
  }

  private async resolve(host: string) {
    try {
      return await this.net.resolve(host);
    } catch (e) {
      throw new DeviceError((e as Error).message);
    }
  }
  private async shown<T>(work: () => Promise<T>) {
    try {
      return await work();
    } catch (e) {
      throw e instanceof DeviceError ? new UnprocessableEntityException(e.message) : e;
    }
  }
  /** Ein Zugang gilt nur für diesen Kunden und genau diese Adresse. */
  private place(tenantId: string, id: string, host: string, port: number) {
    return [tenantId, id, host, port].join(' ');
  }
}
