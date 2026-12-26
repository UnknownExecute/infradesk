import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { FAILURES, conditions, today, type Alert, type Found, type Observed } from '@infradesk/model';
import { AgentsService } from './agents.service';
import type { User } from './auth.service';
import { ConnectionsService } from './connections.service';
import { Db } from './db';
import { PlansService } from './plans.service';
import { ScanService } from './scan.service';
import { SupportService } from './support.service';
import { pool } from './network';

const TICK = 60_000;
const SERVICES_EVERY = 5 * 60_000;
/** So lange darf ein Programm schweigen, etwa während sein Computer neu startet */
const SILENT = 10 * 60_000;
/** Behobenes bleibt so viele Tage sichtbar */
const KEEP = 14;
const AT_ONCE = 8;

/** Ruft Anbindungen regelmäßig ab, prüft Dienste und führt die Liste der Warnungen. Der Plan bleibt unberührt. */
@Injectable()
export class WatchService implements OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private current?: Promise<void>;
  private readonly checked = new Map<string, number>();
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(PlansService) private readonly plans: PlansService,
    @Inject(ConnectionsService) private readonly connections: ConnectionsService,
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(ScanService) private readonly scans: ScanService,
    @Inject(SupportService) private readonly support: SupportService,
  ) {}

  start() {
    this.timer = setInterval(() => (this.current ??= this.tick().catch((e: unknown) => console.error('Regelmäßiger Abruf fehlgeschlagen', e)).finally(() => (this.current = undefined))), TICK);
  }
  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.current;
  }

  async tick() {
    const tenants = await this.db.system((q) => q<{ id: string }>('select id from tenants'));
    // Ein langsames Gerät bei einem Kunden hält die anderen nicht auf
    await pool(tenants, AT_ONCE, async ({ id }) => {
      try {
        await pool(await this.connections.due(id), 4, async (c) => void (await this.connections.fetch(id, c).catch((e: unknown) => console.error('Abruf fehlgeschlagen', e))));
        await this.checkServices(id);
        await this.refresh(id);
      } catch (e) {
        console.error('Überwachung fehlgeschlagen', e);
      }
    });
  }

  /** Nur über ein Programm beim Kunden. Ein Notebook, das unterwegs ist, würde sonst lauter Ausfälle melden. */
  private async checkServices(tenantId: string) {
    if (Date.now() - (this.checked.get(tenantId) ?? 0) < SERVICES_EVERY || !(await this.agents.online(tenantId)).length) return;
    this.checked.set(tenantId, Date.now());
    const open = await this.scans.services(tenantId).catch(() => undefined);
    if (!open) return;
    // Nach dem ersten Fehlschlag gleich noch einmal prüfen
    if (await this.saveServices(tenantId, open)) this.checked.delete(tenantId);
  }

  private saveServices(tenantId: string, open: Record<string, boolean>) {
    return this.db.tenant(tenantId, async (q) => {
      await q('delete from service_checks where not (service_id = any($1::text[]))', [Object.keys(open)]);
      let unsure = false;
      for (const [id, ok] of Object.entries(open)) {
        const [row] = await q<{ known: boolean; failures: number }>(
          `insert into service_checks (tenant_id, service_id, open, known, failures) values ($1, $2, $3, $3, case when $3 then 0 else 1 end)
           on conflict (tenant_id, service_id) do update set open = excluded.open, known = service_checks.known or excluded.open,
             failures = case when excluded.open then 0 else service_checks.failures + 1 end, checked_at = now() returning known, failures`,
          [tenantId, id, ok],
        );
        unsure ||= !!row?.known && row.failures > 0 && row.failures < FAILURES;
      }
      return unsure;
    });
  }

  /** Gleicht die Liste der Warnungen mit dem ab, was gerade gilt. */
  private async refresh(tenantId: string) {
    const { doc } = await this.plans.plan(tenantId);
    const [agents, cycles] = await Promise.all([this.agents.list(tenantId), this.support.cycles(doc.services.flatMap((s) => s.product ?? []))]);
    await this.db.tenant(tenantId, async (q) => {
      // Zwei Abgleiche zugleich würden sich gegenseitig überholen
      await q('select 1 from tenants for update');
      const connections = await q<Observed['connections'][number] & { found: Found | null }>('select id, kind, host, found, failures, error from connections order by created_at');
      const dead = await q<{ id: string }>('select service_id as id from service_checks where known and not open and failures >= $1', [FAILURES]);
      const now = conditions(
        doc,
        { connections, agents: agents.map((a) => ({ id: a.id, name: a.name, silent: !a.online && !!a.seenAt && Date.now() - new Date(a.seenAt).getTime() > SILENT })), deadServices: dead.map((d) => d.id), cycles },
        today(),
      );
      for (const c of now)
        await q(
          `insert into alerts (tenant_id, key, level, title, text, target) values ($1, $2, $3, $4, $5, $6)
           on conflict (tenant_id, key) do update set level = excluded.level, title = excluded.title, text = excluded.text, target = excluded.target,
             since = case when alerts.resolved_at is null then alerts.since else now() end, muted_by = case when alerts.resolved_at is null then alerts.muted_by end, resolved_at = null`,
          [tenantId, c.key, c.level, c.title, c.text, c.target ? JSON.stringify(c.target) : null],
        );
      await q('update alerts set resolved_at = now() where resolved_at is null and not (key = any($1::text[]))', [now.map((c) => c.key)]);
      await q(`delete from alerts where resolved_at < now() - interval '${KEEP} days'`);
    });
  }

  async alerts(tenantId: string) {
    await this.refresh(tenantId);
    return {
      alerts: await this.db.tenant(tenantId, (q) =>
        q<Alert>(
          `select key, level, title, text, target, since, resolved_at as "resolvedAt", muted_by as "mutedBy" from alerts
           order by resolved_at desc nulls first, array_position(array['bad', 'warn', 'info'], level), since desc, key`,
        ),
      ),
    };
  }

  /** Eine stumme Warnung zählt nicht mehr mit, bis sie behoben ist und neu auftritt. */
  async mute(user: User, tenantId: string, key: string, muted: boolean) {
    await this.db.tenant(tenantId, (q) => q('update alerts set muted_by = $2 where key = $1 and resolved_at is null', [key, muted ? user.name : null]));
    return {};
  }

  async counts(user: User): Promise<Record<string, { bad: number; warn: number }>> {
    const out: Record<string, { bad: number; warn: number }> = {};
    for (const t of await this.plans.tenants(user)) {
      const [row] = await this.db.tenant(t.id, (q) => q<{ bad: number; warn: number }>("select count(*) filter (where level = 'bad')::int as bad, count(*) filter (where level = 'warn')::int as warn from alerts where resolved_at is null and muted_by is null"));
      out[t.id] = row!;
    }
    return out;
  }
}
