import { mkdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { migrations } from './migrations';

export type Query = <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<T[]>;

interface Driver {
  transaction<T>(fn: (q: Query, exec: (sql: string) => Promise<unknown>) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** PostgreSQL im eigenen Prozess, ohne Installation. Die Daten liegen in einem Ordner. */
async function embedded(dir?: string): Promise<Driver> {
  if (dir) mkdirSync(dir, { recursive: true });
  const db = await PGlite.create(dir);
  return {
    transaction: (fn) =>
      db.transaction((tx) =>
        fn(async <T>(sql: string, params?: unknown[]) => (await tx.query<T>(sql, params)).rows, (sql) => tx.exec(sql)),
      ) as ReturnType<typeof fn>,
    close: () => db.close(),
  };
}

function server(connectionString: string): Driver {
  const pool = new pg.Pool({ connectionString });
  // Verbindungsabbrüche im Leerlauf dürfen den Dienst nicht beenden
  pool.on('error', (e) => console.error('Datenbankverbindung verloren:', e.message));
  return {
    async transaction(fn) {
      const client = await pool.connect();
      let broken = false;
      try {
        await client.query('begin');
        const result = await fn(
          async <T>(sql: string, params?: unknown[]) => (await client.query(sql, params)).rows as T[],
          (sql) => client.query(sql),
        );
        await client.query('commit');
        return result;
      } catch (e) {
        await client.query('rollback').catch(() => (broken = true));
        throw e;
      } finally {
        client.release(broken);
      }
    },
    close: () => pool.end(),
  };
}

export class Db {
  private constructor(private readonly driver: Driver) {}

  /** `url` verbindet zu einem PostgreSQL-Server, sonst läuft die Datenbank eingebettet in `dir`. */
  static async open({ url, dir }: { url?: string; dir?: string }) {
    const db = new Db(url ? server(url) : await embedded(dir));
    await db.migrate();
    return db;
  }

  private migrate() {
    return this.driver.transaction(async (q, exec) => {
      await q('select pg_advisory_xact_lock(4711)');
      await exec('create table if not exists migrations (id int primary key, at timestamptz not null default now())');
      const [{ last }] = (await q<{ last: number }>('select coalesce(max(id), 0)::int as last from migrations')) as [{ last: number }];
      for (let i = last; i < migrations.length; i++) {
        await exec(migrations[i]!);
        await q('insert into migrations (id) values ($1)', [i + 1]);
      }
    });
  }

  /** Voller Zugriff. Nur für Benutzer, Rechte und die Kundenliste, nie für Kundendaten. */
  system<T>(fn: (q: Query) => Promise<T>) {
    return this.driver.transaction((q) => fn(q));
  }

  /**
   * Zugriff auf genau einen Kunden. Die Datenbank selbst blendet alle anderen aus,
   * auch wenn in einer Abfrage die Bedingung vergessen wird.
   */
  tenant<T>(tenantId: string, fn: (q: Query) => Promise<T>) {
    return this.driver.transaction(async (q) => {
      await q("select set_config('app.tenant_id', $1, true)", [tenantId]);
      await q('set local role infradesk_tenant');
      return fn(q);
    });
  }

  close() {
    return this.driver.close();
  }
}
