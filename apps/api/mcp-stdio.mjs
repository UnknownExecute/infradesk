/**
 * Verbindet KI-Programme, die einen lokalen Befehl starten (Claude Desktop), mit dem laufenden InfraDesk.
 * Reicht jede Nachricht an /mcp weiter und braucht selbst weder Datenbank noch Abhängigkeiten.
 */
import { createInterface } from 'node:readline';

const url = process.argv[2] ?? 'http://127.0.0.1:5190/mcp';
const VERSION = 'io.modelcontextprotocol/protocolVersion';
/** Nötig, sobald die Anmeldung eingerichtet ist */
const key = process.env.INFRADESK_KEY;
let version;

const write = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);

/** Antworten kommen als einzelnes JSON oder als Ereignisstrom */
const messages = (type, body) =>
  type.includes('text/event-stream')
    ? body.split(/\r?\n\r?\n/).map((e) => e.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n')).filter(Boolean).map((d) => JSON.parse(d))
    : [JSON.parse(body)];

async function forward(line) {
  const message = JSON.parse(line);
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(key && { authorization: `Bearer ${key}` }) };
  const own = message.params?._meta?.[VERSION];
  if (own) Object.assign(headers, { 'mcp-method': message.method, ...(message.params.name && { 'mcp-name': encodeURI(message.params.name) }) });
  if (own ?? version) headers['mcp-protocol-version'] = own ?? version;
  try {
    const res = await fetch(url, { method: 'POST', headers, body: line });
    const body = await res.text();
    if (!body) return;
    for (const m of messages(res.headers.get('content-type') ?? '', body)) {
      if (message.method === 'initialize') version = m.result?.protocolVersion;
      // Ein abgelehnter Aufruf nennt seine Kennung nicht immer, das Programm wartet aber darauf
      write(m.id == null && message.id !== undefined ? { ...m, id: message.id } : m);
    }
  } catch {
    if (message.id !== undefined)
      write({ jsonrpc: '2.0', id: message.id, error: { code: -32000, message: 'InfraDesk läuft nicht. Bitte zuerst „InfraDesk starten.cmd“ öffnen.' } });
  }
}

createInterface({ input: process.stdin }).on('line', (line) => line.trim() && void forward(line));
