import { randomUUID } from 'node:crypto';
import { ConflictException, Inject, Injectable, NotFoundException, type OnModuleDestroy } from '@nestjs/common';
import { AuthService, type User } from './auth.service';
import { Db } from './db';
import { DeviceError } from './device-client';
import { RESULTS, type Job, type Progress, type Result } from './jobs';
import { hashToken, newToken } from './password';

export interface Agent {
  id: string;
  name: string;
  computer: string | null;
  version: string | null;
  networks: string[];
  seenAt: string | null;
  online: boolean;
}
export interface Hello {
  computer: string;
  version: string;
  networks: string[];
}
const FIELDS = 'id, name, computer, version, networks, seen_at as "seenAt"';

/** So lange wartet das Programm auf Arbeit, bevor es neu fragt */
const HOLD = 25_000;
const ONLINE = 90_000;
/** Ohne Lebenszeichen gilt eine Arbeit als verloren */
const LOST = 120_000;

interface Running {
  agentId: string;
  job: Job;
  progress?: Progress;
  done: (result: unknown) => void;
  fail: (e: Error) => void;
  timer: NodeJS.Timeout;
}

/**
 * Die Programme in den Netzen der Kunden. Sie fragen von sich aus nach Arbeit,
 * deshalb muss beim Kunden nichts von außen erreichbar sein.
 */
@Injectable()
export class AgentsService implements OnModuleDestroy {
  private readonly queues = new Map<string, { id: string; job: Job }[]>();
  private readonly waiting = new Map<string, () => void>();
  private readonly running = new Map<string, Running>();
  private readonly seen = new Map<string, number>();
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  onModuleDestroy() {
    for (const wake of this.waiting.values()) wake();
    for (const id of [...this.running.keys()]) this.end(id, new DeviceError('InfraDesk wird beendet.'));
  }

  /* ---------- Verwalten ---------- */

  list(tenantId: string): Promise<Agent[]> {
    return this.db.tenant(tenantId, async (q) => (await q<Omit<Agent, 'online'>>(`select ${FIELDS} from agents order by created_at`)).map((a) => ({ ...a, online: this.isOnline(a) })));
  }
  async online(tenantId: string) {
    return (await this.list(tenantId)).filter((a) => a.online);
  }
  async mustBeOnline(tenantId: string, id: string) {
    const agent = (await this.list(tenantId)).find((a) => a.id === id);
    if (!agent) throw new NotFoundException('Dieses Programm gibt es nicht.');
    if (!agent.online) throw new ConflictException(`Das Programm „${agent.name}“ ist gerade nicht verbunden.`);
  }

  async create(user: User, tenantId: string, name: string) {
    const token = `ifa_${newToken()}`;
    const [agent] = await this.db.tenant(tenantId, (q) => q<{ id: string }>('insert into agents (tenant_id, name, hash) select id, $2, $3 from tenants where id = $1 returning id', [tenantId, name, hashToken(token)]));
    if (!agent) throw new NotFoundException('Diesen Kunden gibt es nicht.');
    await this.auth.record(user, `Programm beim Kunden „${name}“ angelegt`);
    return { id: agent.id, token };
  }

  /** Der bisherige Schlüssel gilt danach nicht mehr. */
  async renewKey(user: User, tenantId: string, id: string) {
    const token = `ifa_${newToken()}`;
    const [agent] = await this.db.tenant(tenantId, (q) => q<{ name: string }>('update agents set hash = $2, seen_at = null where id = $1 returning name', [id, hashToken(token)]));
    if (!agent) throw new NotFoundException('Dieses Programm gibt es nicht.');
    this.drop(id);
    await this.auth.record(user, `Neuer Schlüssel für das Programm beim Kunden „${agent.name}“`);
    return { id, token };
  }

  async remove(user: User, tenantId: string, id: string) {
    const agent = await this.db.tenant(tenantId, async (q) => {
      if ((await q('select 1 from connections where agent_id = $1', [id])).length) throw new ConflictException('Über dieses Programm laufen noch Anbindungen. Entferne zuerst diese.');
      return (await q<{ name: string }>('delete from agents where id = $1 returning name', [id]))[0];
    });
    if (!agent) throw new NotFoundException('Dieses Programm gibt es nicht.');
    this.drop(id);
    await this.auth.record(user, `Programm beim Kunden „${agent.name}“ entfernt`);
    return {};
  }

  /* ---------- Arbeit vergeben ---------- */

  /** Wirft `DeviceError`, wenn das Programm nicht antwortet oder die Arbeit scheitert. */
  ask<J extends Job>(agentId: string, job: J, progress?: Progress): Promise<Result<J['do']>> {
    return new Promise<unknown>((done, fail) => {
      const id = randomUUID();
      this.running.set(id, { agentId, job, progress, done, fail, timer: this.clock(id) });
      this.queues.set(agentId, [...(this.queues.get(agentId) ?? []), { id, job }]);
      this.waiting.get(agentId)?.();
    }) as Promise<Result<J['do']>>;
  }

  private clock(id: string) {
    return setTimeout(() => this.end(id, new DeviceError('Das Programm beim Kunden antwortet nicht.')), LOST).unref();
  }

  private end(id: string, outcome: unknown) {
    const work = this.running.get(id);
    if (!work) return;
    clearTimeout(work.timer);
    this.running.delete(id);
    this.queues.set(work.agentId, (this.queues.get(work.agentId) ?? []).filter((x) => x.id !== id));
    if (outcome instanceof Error) work.fail(outcome);
    else work.done(outcome);
  }

  private drop(agentId: string) {
    this.seen.delete(agentId);
    for (const [id, work] of [...this.running]) if (work.agentId === agentId) this.end(id, new DeviceError('Die Verbindung zum Programm beim Kunden wurde beendet.'));
    this.waiting.get(agentId)?.();
  }

  /* ---------- Anfragen der Programme ---------- */

  async byKey(token: string | undefined): Promise<string | undefined> {
    if (!token) return undefined;
    const [agent] = await this.db.system((q) => q<{ id: string }>('select id from agents where hash = $1', [hashToken(token)]));
    return agent?.id;
  }

  /** Liefert die nächste Arbeit oder nach einer Weile nichts. `gone` meldet, dass die Verbindung weg ist. */
  async next(agentId: string, hello: Hello, gone: AbortSignal) {
    const last = this.seen.get(agentId) ?? 0;
    this.seen.set(agentId, Date.now());
    if (Date.now() - last > ONLINE / 3 || last === 0)
      await this.db.system((q) => q('update agents set computer = $2, version = $3, networks = $4, seen_at = now() where id = $1', [agentId, hello.computer, hello.version, JSON.stringify(hello.networks)]));
    if (!this.queues.get(agentId)?.length && !gone.aborted) {
      // Fragt dasselbe Programm doppelt, bekommt nur die neuere Anfrage Arbeit
      this.waiting.get(agentId)?.();
      await new Promise<void>((done) => {
        const wake = () => {
          clearTimeout(timer);
          gone.removeEventListener('abort', wake);
          if (this.waiting.get(agentId) === wake) this.waiting.delete(agentId);
          done();
        };
        const timer = setTimeout(wake, HOLD);
        gone.addEventListener('abort', wake);
        this.waiting.set(agentId, wake);
      });
    }
    if (this.seen.has(agentId)) this.seen.set(agentId, Date.now());
    return gone.aborted ? undefined : this.queues.get(agentId)?.shift();
  }

  /** Setzt die Uhr zurück und sagt, ob die Arbeit abgebrochen werden soll. */
  report(agentId: string, id: string, p: { done: number; total: number }) {
    const work = this.running.get(id);
    if (work?.agentId !== agentId) return { stop: true };
    clearTimeout(work.timer);
    work.timer = this.clock(id);
    return { stop: !!work.progress?.(p) };
  }

  finish(agentId: string, id: string, outcome: { error?: string; result?: unknown }) {
    const work = this.running.get(id);
    if (work?.agentId !== agentId) return {};
    const parsed = outcome.error ? undefined : RESULTS[work.job.do].safeParse(outcome.result);
    this.end(id, parsed?.success ? parsed.data : new DeviceError(outcome.error ?? 'Das Programm beim Kunden hat eine unverständliche Antwort geschickt. Ist es veraltet?'));
    return {};
  }

  private isOnline(a: Pick<Agent, 'id' | 'seenAt'>) {
    return Date.now() - Math.max(this.seen.get(a.id) ?? 0, a.seenAt ? new Date(a.seenAt).getTime() : 0) < ONLINE;
  }
}
