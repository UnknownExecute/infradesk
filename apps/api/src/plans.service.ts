import { ConflictException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import {
  demoDoc, docProblems, emptyDoc, entityKey, fromEntities, parseEntity, stable, toEntities,
  type Change, type Data, type Doc, type Entity, type Kind,
} from '@infradesk/model';
import { ZodError } from 'zod';
import { Db, type Query } from './db';

export interface User {
  id: string;
  name: string;
}
export interface Tenant {
  id: string;
  name: string;
}
/** Woher eine Änderung kommt. KI, Scan und Anbindungen kommen in den nächsten Stufen dazu. */
export type Source = 'ui';

interface Row extends Entity {
  rev: number;
}
export interface LogGroup {
  seq: number;
  at: string;
  actor: string;
  source: Source;
  total: number;
  changes: { kind: Kind; id: string; before: Data | null; after: Data | null }[];
}
const LOG_GROUPS = 50;
const LOG_CHANGES_PER_GROUP = 20;

@Injectable()
export class PlansService {
  constructor(@Inject(Db) private readonly db: Db) {}

  /** Ohne Anmeldung gibt es lokal genau einen Benutzer. */
  async me(): Promise<User | undefined> {
    const [user] = await this.db.system((q) => q<User>('select id, name from users order by created_at limit 1'));
    return user;
  }

  async saveMe(name: string): Promise<User> {
    const user = await this.me();
    const [saved] = await this.db.system((q) =>
      user
        ? q<User>('update users set name = $2 where id = $1 returning id, name', [user.id, name])
        : q<User>('insert into users (name) values ($1) returning id, name', [name]),
    );
    return saved!;
  }

  tenants(): Promise<Tenant[]> {
    return this.db.system((q) => q<Tenant>('select id, name from tenants order by lower(name), created_at'));
  }

  async createTenant(user: User, name: string, template: 'empty' | 'demo'): Promise<Tenant> {
    const [tenant] = await this.db.system((q) => q<Tenant>('insert into tenants (name) values ($1) returning id, name', [name]));
    const doc: Doc = { ...(template === 'demo' ? demoDoc() : emptyDoc()), company: name };
    await this.change(user, 'ui', tenant!.id, toEntities(doc).map((e) => ({ ...e, base: 0 })));
    return tenant!;
  }

  async plan(tenantId: string) {
    return this.db.tenant(tenantId, async (q) => {
      const seq = await this.seq(q);
      const rows = await this.rows(q);
      return { seq, doc: fromEntities(rows), revs: Object.fromEntries(rows.map((r) => [entityKey(r), r.rev])) };
    });
  }

  version(tenantId: string) {
    return this.db.tenant(tenantId, async (q) => ({ seq: await this.seq(q) }));
  }

  /** Übernimmt alle Änderungen oder keine. */
  change(user: User, source: Source, tenantId: string, changes: Change[]) {
    return this.db.tenant(tenantId, async (q) => {
      const seq = (await this.seq(q, true)) + 1;
      const now = new Map((await this.rows(q)).map((r) => [entityKey(r), r]));
      const revs: Record<string, number> = {};
      const todo: { change: Change; before: Data | null; after: Data | null }[] = [];
      const conflicts: string[] = [];

      for (const change of changes) {
        const key = entityKey(change);
        const old = now.get(key);
        const after = change.data && this.parse(change);
        // Schon genau so gespeichert, etwa weil nur die Antwort verloren ging
        if (stable(old?.data ?? null) === stable(after)) {
          if (old) revs[key] = old.rev;
          continue;
        }
        if ((old?.rev ?? 0) !== change.base) {
          conflicts.push(key);
          continue;
        }
        todo.push({ change, before: old?.data ?? null, after });
        if (after) {
          revs[key] = seq;
          now.set(key, { kind: change.kind, id: change.id, data: after, rev: seq });
        } else now.delete(key);
      }
      if (conflicts.length) throw new ConflictException({ message: 'Der Plan wurde inzwischen geändert.', conflicts });
      if (!todo.length) return { seq: seq - 1, revs };

      if (!now.has('settings/main')) throw new UnprocessableEntityException('Die Angaben zur Firma lassen sich nicht löschen.');
      const problems = docProblems(fromEntities(now.values()));
      if (problems.length) throw new UnprocessableEntityException(problems[0]);

      for (const { change, before, after } of todo) {
        const { kind, id } = change;
        if (!after) await q('delete from entities where kind = $1 and id = $2', [kind, id]);
        else
          await q(
            `insert into entities (tenant_id, kind, id, rev, data) values ($1, $2, $3, $4, $5)
             on conflict (tenant_id, kind, id) do update set rev = excluded.rev, data = excluded.data`,
            [tenantId, kind, id, seq, JSON.stringify(after)],
          );
        await q(
          `insert into changes (tenant_id, seq, actor_id, actor_name, source, kind, entity_id, before, after)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [tenantId, seq, user.id, user.name, source, kind, id, before && JSON.stringify(before), after && JSON.stringify(after)],
        );
      }
      await q('update tenants set seq = $1, name = $2', [seq, now.get('settings/main')!.data.company]);
      return { seq, revs };
    });
  }

  log(tenantId: string, before = 2 ** 31 - 1): Promise<LogGroup[]> {
    return this.db.tenant(tenantId, async (q) => {
      await this.seq(q);
      const rows = await q<{ seq: number; at: Date; actor: string; source: Source; total: number; kind: Kind; id: string; before: Data | null; after: Data | null }>(
        `select * from (
           select seq, at, actor_name as actor, source, kind, entity_id as id, before, after,
                  count(*) over (partition by seq)::int as total,
                  row_number() over (partition by seq order by id) as n
           from changes
           where seq in (select distinct seq from changes where seq < $1 order by seq desc limit ${LOG_GROUPS})
         ) x where n <= ${LOG_CHANGES_PER_GROUP} order by seq desc, n`,
        [before],
      );
      const groups: LogGroup[] = [];
      for (const { seq, at, actor, source, total, ...rest } of rows) {
        if (groups.at(-1)?.seq !== seq) groups.push({ seq, at: at.toISOString(), actor, source, total, changes: [] });
        groups.at(-1)!.changes.push({ kind: rest.kind, id: rest.id, before: rest.before, after: rest.after });
      }
      return groups;
    });
  }

  private parse(change: Change): Data {
    try {
      return parseEntity(change.kind, change.id, change.data);
    } catch (e) {
      if (e instanceof ZodError) {
        const issue = e.issues[0]!;
        throw new UnprocessableEntityException(`Ungültige Angabe bei „${issue.path.join('.')}“: ${issue.message}`);
      }
      throw new UnprocessableEntityException((e as Error).message);
    }
  }

  /** Stand des Kunden. Mit `lock` warten weitere Änderungen, bis diese fertig ist. */
  private async seq(q: Query, lock = false) {
    const [row] = await q<{ seq: number }>(`select seq from tenants${lock ? ' for update' : ''}`);
    if (!row) throw new NotFoundException('Diesen Kunden gibt es nicht.');
    return row.seq;
  }

  private rows(q: Query) {
    return q<Row>('select kind, id, rev, data from entities order by ord');
  }
}
