import { ConflictException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import {
  applyChanges, confirm, demoDoc, diff, docProblems, emptyDoc, entityKey, fromEntities, logMaintenance, outdated, parseEntity, runAll, stable, toEntities,
  type Change, type Data, type Doc, type Entity, type Kind, type MaintenanceNote, type Operation,
} from '@infradesk/model';
import { ZodError } from 'zod';
import { Db, type Query } from './db';

export interface User {
  id: string;
  name: string;
}
export type AiAccess = 'off' | 'propose' | 'log';
export interface Tenant {
  id: string;
  name: string;
  ai: AiAccess;
}
/** Woher eine Änderung kommt: Oberfläche, freigegebener Vorschlag der KI oder direkter Eintrag der KI */
export type Source = 'ui' | 'ai-approved' | 'ai';

export interface Proposal {
  id: string;
  source: 'ai';
  title: string;
  reason: string;
  status: 'open' | 'accepted' | 'rejected' | 'withdrawn';
  /** Zählt mit, wenn die KI den Vorschlag ergänzt */
  rev: number;
  /** Was der Vorschlag tut, ein Satz je Schritt */
  steps: string[];
  changes: Change[];
  createdAt: string;
}
const PROPOSAL = `id, source, title, reason, status, rev, steps, changes, created_at as "createdAt"`;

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
    return this.db.system((q) => q<Tenant>('select id, name, ai from tenants order by lower(name), created_at'));
  }

  async createTenant(user: User, name: string, template: 'empty' | 'demo'): Promise<Tenant> {
    const [tenant] = await this.db.system((q) => q<Tenant>('insert into tenants (name) values ($1) returning id, name, ai', [name]));
    const doc: Doc = { ...(template === 'demo' ? demoDoc() : emptyDoc()), company: name };
    await this.change(user, 'ui', tenant!.id, toEntities(doc).map((e) => ({ ...e, base: 0 })));
    return tenant!;
  }

  async setAi(tenantId: string, ai: AiAccess): Promise<Tenant> {
    const [tenant] = await this.db.system((q) => q<Tenant>('update tenants set ai = $2 where id = $1 returning id, name, ai', [tenantId, ai]));
    if (!tenant) throw new NotFoundException('Diesen Kunden gibt es nicht.');
    return tenant;
  }

  plan(tenantId: string) {
    return this.db.tenant(tenantId, (q) => this.read(q));
  }

  /** Kennzahlen, an denen ein offenes Fenster erkennt, dass es etwas Neues gibt */
  version(tenantId: string) {
    return this.db.tenant(tenantId, async (q) => {
      const seq = await this.seq(q);
      const [p] = await q<{ proposals: string }>("select coalesce(string_agg(id || ':' || rev, ',' order by created_at), '') as proposals from proposals where status = 'open'");
      return { seq, proposals: p!.proposals };
    });
  }

  /** Übernimmt alle Änderungen oder keine. */
  change(user: User, source: Source, tenantId: string, changes: Change[]) {
    return this.db.tenant(tenantId, (q) => this.write(q, user, source, tenantId, changes));
  }

  private async write(q: Query, user: User, source: Source, tenantId: string, changes: Change[]) {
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
    this.check(fromEntities(now.values()));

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
  }

  /* ---------- Vorschläge ---------- */

  proposals(tenantId: string): Promise<Proposal[]> {
    return this.db.tenant(tenantId, async (q) => {
      await this.seq(q);
      return q<Proposal>(`select ${PROPOSAL} from proposals where status = 'open' order by created_at`);
    });
  }

  proposal(tenantId: string, id: string): Promise<Proposal> {
    return this.db.tenant(tenantId, (q) => this.findProposal(q, id));
  }

  /** Legt einen Vorschlag an oder ergänzt einen offenen. Der Plan selbst bleibt unverändert. */
  propose(tenantId: string, input: { title: string; reason?: string; operations: Operation[]; extend?: string }): Promise<Proposal> {
    return this.db.tenant(tenantId, async (q) => {
      const now = await this.read(q, true);
      const saved = confirm(now.doc, now.revs);
      const old = input.extend === undefined ? undefined : await this.findProposal(q, input.extend, true);
      if (old && outdated(saved, old.changes).length)
        throw new ConflictException('Der Plan wurde seit diesem Vorschlag geändert. Ziehe ihn zurück und lege einen neuen an.');
      const { doc, done } = runAll(old ? applyChanges(now.doc, old.changes) : now.doc, input.operations);
      this.check(doc);
      const { changes } = diff(saved, doc);
      for (const c of changes) if (c.data) this.parse(c);
      if (!changes.length) throw new UnprocessableEntityException('Der Vorschlag ändert nichts.');
      const [proposal] = old
        ? await q<Proposal>(
            `update proposals set title = $2, reason = $3, steps = $4, changes = $5, rev = rev + 1 where id = $1 returning ${PROPOSAL}`,
            [old.id, input.title, input.reason ?? old.reason, JSON.stringify([...old.steps, ...done]), JSON.stringify(changes)],
          )
        : await q<Proposal>(
            `insert into proposals (tenant_id, source, title, reason, steps, changes) values ($1, 'ai', $2, $3, $4, $5) returning ${PROPOSAL}`,
            [tenantId, input.title, input.reason ?? '', JSON.stringify(done), JSON.stringify(changes)],
          );
      return proposal!;
    });
  }

  /** `rev` ist die Fassung, die der Mensch gesehen hat. Eine spätere wird nicht ungesehen übernommen. */
  accept(user: User, tenantId: string, id: string, rev: number) {
    return this.db.tenant(tenantId, async (q) => {
      const proposal = await this.findProposal(q, id, true);
      if (proposal.rev !== rev) throw new ConflictException('Der Vorschlag wurde inzwischen ergänzt. Bitte noch einmal ansehen.');
      const result = await this.write(q, user, 'ai-approved', tenantId, proposal.changes);
      await this.decide(q, id, 'accepted', user.name);
      return result;
    });
  }

  close(tenantId: string, id: string, status: 'rejected' | 'withdrawn', by: string) {
    return this.db.tenant(tenantId, async (q) => {
      await this.findProposal(q, id, true);
      await this.decide(q, id, status, by);
      return { status };
    });
  }

  /** Trägt eine Wartung im Namen des Benutzers ein, wenn der Kunde das der KI erlaubt. */
  logMaintenance(user: User, tenantId: string, entry: MaintenanceNote): Promise<string> {
    return this.db.tenant(tenantId, async (q) => {
      const now = await this.read(q, true);
      const saved = confirm(now.doc, now.revs);
      const doc = structuredClone(now.doc);
      const text = logMaintenance(doc, entry, `${user.name} (KI)`);
      await this.write(q, user, 'ai', tenantId, diff(saved, doc).changes);
      return text;
    });
  }

  private decide(q: Query, id: string, status: Proposal['status'], by: string) {
    return q('update proposals set status = $2, decided_at = now(), decided_by = $3 where id = $1', [id, status, by]);
  }

  /** Mit `open` nur, wenn noch nicht entschieden, und gesperrt bis zum Ende der Änderung */
  private async findProposal(q: Query, id: string, open = false): Promise<Proposal> {
    const [p] = await q<Proposal>(`select ${PROPOSAL} from proposals where id = $1${open ? ' for update' : ''}`, [id]);
    if (!p) throw new NotFoundException('Diesen Vorschlag gibt es nicht.');
    if (open && p.status !== 'open') throw new ConflictException('Über diesen Vorschlag ist schon entschieden.');
    return p;
  }

  private check(doc: Doc) {
    const [problem] = docProblems(doc);
    if (problem) throw new UnprocessableEntityException(problem);
  }

  private async read(q: Query, lock = false) {
    const seq = await this.seq(q, lock);
    const rows = await this.rows(q);
    return { seq, doc: fromEntities(rows), revs: Object.fromEntries(rows.map((r) => [entityKey(r), r.rev])) };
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
