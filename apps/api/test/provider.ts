import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';

/** Ein kleiner Anbieter für OpenID Connect. Auf seiner Seite klickt man an, wer man ist. */
export async function openTestProvider(people: Record<string, string>) {
  const CLIENT = 'infradesk';
  const SECRET = 'geheim & sicher';
  const keys = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: '1', alg: 'RS256', use: 'sig' };
  const codes = new Map<string, URLSearchParams>();
  /** Zum Verfälschen des Tokens in den Tests */
  const tamper: { claims?: object; key?: Awaited<ReturnType<typeof generateKeyPair>>['privateKey'] } = {};
  let issuer = '';

  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, issuer);
    const json = (body: unknown, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (url.pathname === '/realms/test/.well-known/openid-configuration')
      return json({ issuer, authorization_endpoint: `${issuer}/auth`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/certs`, response_types_supported: ['code'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'] });
    if (url.pathname.endsWith('/certs')) return json({ keys: [jwk] });
    if (url.pathname.endsWith('/auth')) {
      const who = url.searchParams.get('who');
      if (!who) {
        const link = (name: string, text: string) => `<p><a href="?${new URLSearchParams([...url.searchParams, ['who', name]]).toString().replaceAll('&', '&amp;')}">${text}</a></p>`;
        return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<h1>Testanbieter</h1>${Object.values(people).map((p) => link(p, p)).join('')}${link('-', 'Abbrechen')}`);
      }
      const back = new URL(url.searchParams.get('redirect_uri')!);
      back.searchParams.set('state', url.searchParams.get('state')!);
      // Schickt Keycloak ebenfalls mit
      back.searchParams.set('session_state', randomUUID());
      if (who === '-') back.searchParams.set('error', 'access_denied');
      else {
        const code = randomUUID();
        codes.set(code, url.searchParams);
        back.searchParams.set('code', code);
      }
      return res.writeHead(302, { location: back.href }).end();
    }
    if (url.pathname.endsWith('/token')) {
      let text = '';
      for await (const part of req) text += part;
      const form = new URLSearchParams(text);
      const asked = codes.get(form.get('code')!);
      codes.delete(form.get('code')!);
      if (form.get('client_id') !== CLIENT || form.get('client_secret') !== SECRET) return json({ error: 'invalid_client', error_description: 'Geheimnis abgelaufen' }, 401);
      const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
      if (!asked || asked.get('code_challenge') !== challenge || asked.get('redirect_uri') !== form.get('redirect_uri')) return json({ error: 'invalid_grant' }, 400);
      const email = asked.get('who')!;
      const sub = Object.keys(people).find((id) => people[id] === email)!;
      const claims = { iss: issuer, aud: CLIENT, sub, nonce: asked.get('nonce'), preferred_username: email, email, ...tamper.claims };
      const token = await new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: '1' }).setIssuedAt().setExpirationTime('5m').sign(tamper.key ?? keys.privateKey);
      return json({ access_token: 'x', token_type: 'Bearer', expires_in: 300, id_token: token });
    }
    json({}, 404);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  issuer = `http://localhost:${(server.address() as AddressInfo).port}/realms/test`;
  return { issuer, clientId: CLIENT, secret: SECRET, tamper, close: () => new Promise((done) => (server.closeAllConnections(), server.close(done))) };
}
