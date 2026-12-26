import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const N = 2 ** 16;
const derive = (password: string, salt: Buffer, n = N, r = 8, p = 2) =>
  new Promise<Buffer>((done, fail) => scrypt(password.normalize('NFKC'), salt, 32, { N: n, r, p, maxmem: 256 * n * r }, (e, key) => (e ? fail(e) : done(key))));

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return ['scrypt', N, 8, 2, salt.toString('base64'), (await derive(password, salt)).toString('base64')].join('$');
}

/** Für unbekannte Anmeldenamen, damit die Antwort gleich lange dauert */
const nobody = hashPassword(randomBytes(16).toString('hex'));

export async function checkPassword(password: string, stored: string | null | undefined) {
  const [, n, r, p, salt, key] = (stored ?? (await nobody)).split('$') as [string, string, string, string, string, string];
  const right = Buffer.from(key, 'base64');
  const same = timingSafeEqual(await derive(password, Buffer.from(salt, 'base64'), +n, +r, +p), right);
  return same && !!stored;
}

export const newToken = () => randomBytes(32).toString('base64url');
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
