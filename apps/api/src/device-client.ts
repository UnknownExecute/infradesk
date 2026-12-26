import { request } from 'node:http';
import { isIP } from 'node:net';
import { connect, type TLSSocket } from 'node:tls';
import type { z } from 'zod';

/** Ein Fehler, dessen Text der Benutzer sehen soll */
export class DeviceError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export interface Target {
  host: string;
  /** Geprüfte Adresse zu `host` */
  ip: string;
  port: number;
  /** Vom Benutzer bestätigtes Zertifikat. Ohne muss es von einer bekannten Stelle stammen. */
  fingerprint?: string | null;
}

const WAIT = 10_000;
const MAX = 20 * 2 ** 20;

/** Baut die Verbindung auf, schickt aber noch nichts. */
function open({ host, ip, port }: Target, signal?: AbortSignal) {
  return new Promise<TLSSocket>((done, fail) => {
    // Ob das Zertifikat gilt, entscheidet der Aufrufer, bevor er etwas sendet
    const socket = connect({ host: ip, port, servername: isIP(host) ? undefined : host, rejectUnauthorized: false, ALPNProtocols: ['http/1.1'] });
    const stop = () => socket.destroy(new DeviceError('Das Abrufen dauert zu lange.'));
    if (signal?.aborted) stop();
    signal?.addEventListener('abort', stop, { once: true });
    socket.once('close', () => signal?.removeEventListener('abort', stop));
    socket.setTimeout(WAIT, () => socket.destroy(new DeviceError(`${host}:${port} antwortet nicht.`)));
    socket.once('secureConnect', () => done(socket));
    socket.on('error', (e: NodeJS.ErrnoException) =>
      fail(e instanceof DeviceError ? e : new DeviceError(e.code === 'ECONNREFUSED' ? `Auf ${host} ist Port ${port} geschlossen.` : `${host}:${port} ist nicht erreichbar.`)),
    );
  });
}

export async function certificate(target: Target) {
  const socket = await open(target);
  const { fingerprint256: fingerprint } = socket.getPeerX509Certificate()!;
  const trusted = socket.authorized;
  socket.destroy();
  return { trusted, fingerprint };
}

interface Options {
  headers?: Record<string, string>;
  body?: unknown;
  method?: 'GET' | 'POST';
}

/** Fragt ein Gerät. Folgt keinen Weiterleitungen, damit der Zugang nirgendwo anders landet. */
export class DeviceClient {
  headers: Record<string, string> = {};
  constructor(
    private readonly target: Target,
    private readonly signal: AbortSignal,
  ) {}

  async read<T extends z.ZodType>(schema: T, path: string, options: Options = {}): Promise<z.infer<T>> {
    const text = await this.send(path, options);
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      throw new DeviceError('Das Gerät antwortet anders als erwartet. Stimmen Art und Adresse?');
    }
    const parsed = schema.safeParse(data);
    if (!parsed.success) throw new DeviceError('Das Gerät antwortet anders als erwartet. Stimmen Art und Adresse?');
    return parsed.data;
  }

  /** Für Angaben, die nicht jedes Gerät hat oder nicht jeder Zugang lesen darf */
  async maybe<T extends z.ZodType>(schema: T, path: string, options: Options = {}): Promise<z.infer<T> | undefined> {
    try {
      return await this.read(schema, path, options);
    } catch (e) {
      if (e instanceof DeviceError && !this.signal.aborted) return undefined;
      throw e;
    }
  }

  private async send(path: string, { headers, body, method = 'GET' }: Options): Promise<string> {
    const { host, port, fingerprint } = this.target;
    const socket = await open(this.target, this.signal);
    if (fingerprint ? socket.getPeerX509Certificate()?.fingerprint256 !== fingerprint : !socket.authorized) {
      socket.destroy();
      throw new DeviceError('Das Zertifikat des Geräts ist ein anderes als bestätigt. Wurde es erneuert, entferne die Anbindung und lege sie neu an.');
    }
    const payload = body === undefined ? undefined : JSON.stringify(body);
    return new Promise((done, fail) => {
      const lost = () => fail(new DeviceError(this.signal.aborted ? 'Das Abrufen dauert zu lange.' : `${host}:${port} hat die Verbindung abgebrochen.`));
      socket.once('close', lost);
      const req = request(
        {
          createConnection: () => socket, method, path,
          headers: { host: `${host.includes(':') ? `[${host}]` : host}:${port}`, accept: 'application/json', connection: 'close', ...this.headers, ...headers, ...(payload !== undefined && { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) }) },
        },
        (res) => {
          const parts: Buffer[] = [];
          let size = 0;
          res.on('data', (d: Buffer) => {
            size += d.length;
            if (size > MAX) {
              fail(new DeviceError('Die Antwort des Geräts ist zu groß.'));
              socket.destroy();
            } else parts.push(d);
          });
          res.on('end', () => {
            const status = res.statusCode!;
            if (status === 401 || status === 403) fail(new DeviceError('Das Gerät lehnt den Zugang ab. Stimmt der Schlüssel, und darf er lesen?', status));
            else if (status >= 300) fail(new DeviceError(`Das Gerät meldet einen Fehler (${status}). Stimmen Art und Adresse?`, status));
            else done(Buffer.concat(parts).toString('utf8'));
          });
        },
      );
      req.on('error', lost);
      req.end(payload);
    });
  }
}
