import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { createApp } from './app';
import { HOST, isFree, openData, port, root } from './settings';

if (!(await isFree(HOST, port))) {
  console.error(`Port ${port} ist belegt. Läuft InfraDesk schon? Dann öffne http://localhost:${port}`);
  process.exit(1);
}

const { db, where } = await openData();
const app = await createApp(db, resolve(root, 'apps/web/dist'));
await app.listen(port, HOST);
console.log(`InfraDesk läuft: http://localhost:${port}`);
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
