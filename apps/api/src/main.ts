import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { createApp } from './app';
import { Db } from './db';

const HOST = '127.0.0.1';
const port = Number(process.env.PORT ?? 5190);
const root = resolve(import.meta.dirname, '../../..');

/** Zwei Programme dürfen nie gleichzeitig denselben Datenordner öffnen. */
const free = await new Promise<boolean>((done) => {
  const probe = createServer().once('error', () => done(false));
  probe.listen(port, HOST, () => probe.close(() => done(true)));
});
if (!free) {
  console.error(`Port ${port} ist belegt. Läuft InfraDesk schon? Dann öffne http://localhost:${port}`);
  process.exit(1);
}

const dir = resolve(process.env.INFRADESK_DATA ?? resolve(root, 'data/db'));
const url = process.env.DATABASE_URL;
const db = await Db.open({ url, dir });
const app = await createApp(db, resolve(root, 'apps/web/dist'));
await app.listen(port, HOST);
console.log(`InfraDesk läuft: http://localhost:${port}`);
console.log(url ? 'Datenbank: PostgreSQL-Server' : `Datenbank: ${dir}`);
// Setzt nur "InfraDesk starten.cmd"
if (process.env.INFRADESK_OPEN && process.platform === 'win32')
  spawn('cmd', ['/c', 'start', '', `http://localhost:${port}`], { stdio: 'ignore', detached: true }).unref();

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const)
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    await app.close();
    await db.close();
    process.exit(0);
  });
