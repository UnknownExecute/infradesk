import { Inject, Injectable } from '@nestjs/common';
import type { Cycle } from '@infradesk/model';
import { z } from 'zod';
import { Db } from './db';

const source = () => process.env.EOL_URL ?? 'https://endoflife.date/api/v1/products';
const FRESH = 24 * 3600e3;
/** Nach einem Fehlschlag nicht bei jedem Aufruf neu warten */
const PAUSE = 5 * 60e3;

const Answer = z.object({
  result: z.object({
    releases: z.array(z.object({ name: z.string(), isEol: z.boolean().nullish(), eolFrom: z.string().nullish(), latest: z.object({ name: z.string() }).nullish() })),
  }),
});

/**
 * Fragt endoflife.date, wie lange es für ein Produkt Sicherheitsupdates gibt.
 * Nach außen geht nur die Kennung des Produkts, nie etwas über Kunden, Geräte oder Versionen.
 */
@Injectable()
export class SupportService {
  private readonly failed = new Map<string, number>();
  constructor(@Inject(Db) private readonly db: Db) {}

  /** Nur Produkte mit bekannter Antwort. Ohne Internet gilt die zuletzt geholte. */
  async cycles(products: string[]): Promise<Record<string, Cycle[]>> {
    const list = await Promise.all([...new Set(products)].map(async (p) => [p, await this.product(p)] as const));
    return Object.fromEntries(list.filter((x): x is [string, Cycle[]] => !!x[1]));
  }

  private async product(id: string): Promise<Cycle[] | undefined> {
    const [saved] = await this.db.system((q) => q<{ cycles: Cycle[]; at: Date | string }>('select cycles, fetched_at as at from support_cycles where product = $1', [id]));
    const now = Date.now();
    if ((saved && now - new Date(saved.at).getTime() < FRESH) || now - (this.failed.get(id) ?? 0) < PAUSE) return saved?.cycles;
    try {
      const res = await fetch(`${source()}/${encodeURIComponent(id)}/`, { signal: AbortSignal.timeout(6000) });
      if (!res.ok) throw new Error(String(res.status));
      const cycles = Answer.parse(await res.json()).result.releases.map((r): Cycle => ({ cycle: r.name, eol: r.eolFrom ?? r.isEol ?? null, latest: r.latest?.name }));
      await this.db.system((q) =>
        q('insert into support_cycles (product, cycles) values ($1, $2) on conflict (product) do update set cycles = excluded.cycles, fetched_at = now()', [id, JSON.stringify(cycles)]),
      );
      return cycles;
    } catch {
      this.failed.set(id, now);
      return saved?.cycles;
    }
  }
}
