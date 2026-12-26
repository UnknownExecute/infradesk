import { hostname } from 'node:os';
import { isPrivateIp } from '@infradesk/model';
import { DeviceError } from './device-client';
import { Job, perform } from './jobs';
import { ownNetworks, realNetwork, type Network } from './network';
import { VERSION } from './version';

/**
 * Das kleine Programm im Netz des Kunden. Es fragt InfraDesk nach Arbeit, erledigt sie hier und schickt das Ergebnis.
 * Es öffnet keinen Port, speichert nichts und kann nur, was in jobs.ts steht: suchen und lesen.
 */

const PROGRESS = 1000;
const REQUEST = 60_000;
const PAUSE = [5, 15, 30, 60];

const log = (text: string) => console.log(`${new Date().toLocaleString('de-AT')}  ${text}`);
const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((done) => {
    const end = () => (clearTimeout(timer), signal?.removeEventListener('abort', end), done());
    const timer = setTimeout(end, ms);
    signal?.addEventListener('abort', end);
  });

class Refused extends Error {}

export function checkUrl(value = ''): URL {
  const url = URL.canParse(value) ? new URL(value) : undefined;
  const inside = url && (url.hostname === 'localhost' || isPrivateIp(url.hostname));
  if (!url || !(url.protocol === 'https:' || (url.protocol === 'http:' && inside))) throw new Error('INFRADESK_URL muss die Adresse von InfraDesk mit https:// sein.');
  return url;
}

export async function runAgent({ url, key, net = realNetwork, signal }: { url: URL; key: string; net?: Network; signal?: AbortSignal }) {
  const post = async (path: string, body: unknown) => {
    const limit = AbortSignal.timeout(REQUEST);
    const res = await fetch(new URL(`/api/agent/${path}`, url), {
      method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify(body), signal: signal ? AbortSignal.any([limit, signal]) : limit,
    });
    if (res.status === 401) throw new Refused('InfraDesk kennt diesen Schlüssel nicht. Lege in InfraDesk einen neuen an.');
    if (!res.ok) throw new Error(`InfraDesk meldet einen Fehler (${res.status}).`);
    return (await res.json()) as unknown;
  };

  const work = async (id: string, input: unknown) => {
    const job = Job.safeParse(input);
    let outcome: { error?: string; result?: unknown };
    if (!job.success) outcome = { error: `Das Programm beim Kunden (Version ${VERSION}) kennt diese Aufgabe nicht. Bitte aktualisiere es.` };
    else {
      let stop = false;
      let now = { done: 0, total: 0 };
      // Auch ohne Fortschritt ein Lebenszeichen, sonst gilt die Arbeit als verloren
      const beat = setInterval(() => void post(`jobs/${id}/progress`, now).then((r) => (stop ||= !!(r as { stop?: boolean }).stop), () => {}), job.data.do === 'scan' ? PROGRESS : 20_000);
      log({ scan: 'Suche im Netz', read: 'Gerät abrufen', certificate: 'Zertifikat ansehen', ports: 'Dienste prüfen' }[job.data.do]);
      try {
        outcome = { result: await perform(net, job.data, (p) => ((now = p), stop)) };
      } catch (e) {
        if (!(e instanceof DeviceError)) console.error(e);
        outcome = { error: e instanceof DeviceError ? e.message : 'Die Aufgabe ist beim Kunden fehlgeschlagen.' };
      } finally {
        clearInterval(beat);
      }
    }
    for (let i = 0; i < 3 && !signal?.aborted; i++) {
      try {
        return void (await post(`jobs/${id}/result`, outcome));
      } catch {
        await wait(3000, signal);
      }
    }
  };

  let failed = 0;
  let connected = false;
  while (!signal?.aborted) {
    try {
      const { work: next } = (await post('next', { computer: hostname().slice(0, 200), version: VERSION, networks: ownNetworks().slice(0, 50) })) as { work: { id: string; job: unknown } | null };
      if (!connected) log(`Verbunden mit ${url.origin}`);
      connected = true;
      failed = 0;
      if (next) void work(next.id, next.job).catch((e: unknown) => console.error(e));
    } catch (e) {
      if (signal?.aborted) return;
      const pause = PAUSE[Math.min(failed++, PAUSE.length - 1)]!;
      if (connected || failed === 1 || e instanceof Refused) log(e instanceof Refused ? e.message : `InfraDesk ist nicht erreichbar, neuer Versuch alle ${PAUSE.at(-1)} Sekunden.`);
      connected = false;
      await wait(pause * 1000, signal);
    }
  }
}
