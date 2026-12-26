import { checkUrl, runAgent } from './agent';

const key = process.env.INFRADESK_KEY;
const stop = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => stop.abort());
try {
  if (!key) throw new Error('INFRADESK_KEY fehlt. Den Schlüssel zeigt InfraDesk beim Anlegen des Programms.');
  await runAgent({ url: checkUrl(process.env.INFRADESK_URL), key, signal: stop.signal });
  process.exit(0);
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
