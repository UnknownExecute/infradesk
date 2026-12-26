import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { createApp } from './app';
import { Config } from './config';
import { HOST, isFree, openData, port, root } from './settings';
import { WatchService } from './watch.service';

if (!(await isFree(HOST, port))) {
  console.error(`Port ${port} ist belegt. Läuft InfraDesk schon? Dann öffne http://localhost:${port}`);
  process.exit(1);
}

const config = Config.from();
if (HOST !== '127.0.0.1' && !config.server) {
  console.error('INFRADESK_HOST braucht auch INFRADESK_URL, sonst wären die Daten ohne Anmeldung erreichbar.');
  process.exit(1);
}
const { db, vault, where } = await openData();
const app = await createApp(db, resolve(root, 'apps/web/dist'), undefined, config, vault);
await app.listen(port, HOST);
app.get(WatchService).start();
console.log(`InfraDesk läuft: ${config.url?.origin ?? `http://localhost:${port}`}`);
console.log(`Datenbank: ${where}`);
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
