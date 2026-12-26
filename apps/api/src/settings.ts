import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { Db } from './db';
import { Vault } from './vault';

/** Im Container lauscht der Dienst auf allen Adressen, nach außen steht der Webserver davor. */
export const HOST = process.env.INFRADESK_HOST ?? '127.0.0.1';
export const port = Number(process.env.PORT ?? 5190);
export const root = resolve(import.meta.dirname, '../../..');

/** Zwei Programme dürfen nie gleichzeitig denselben Datenordner öffnen. */
export const isFree = (host: string, on: number) =>
  new Promise<boolean>((done) => {
    const probe = createServer().once('error', () => done(false));
    probe.listen(on, host, () => probe.close(() => done(true)));
  });

export async function openData() {
  const dir = resolve(process.env.INFRADESK_DATA ?? resolve(root, 'data/db'));
  const url = process.env.DATABASE_URL;
  const vault = url || process.env.INFRADESK_SECRET ? Vault.from(process.env.INFRADESK_SECRET) : Vault.file(`${dir}.key`);
  return { db: await Db.open({ url, dir }), vault, where: url ? 'PostgreSQL-Server' : dir };
}
