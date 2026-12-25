import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

/** Einmalcodes nach RFC 6238, wie sie jede Authenticator-App erzeugt: SHA-1, 6 Stellen, 30 Sekunden */
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP = 30_000;

export function base32(bytes: Buffer) {
  let bits = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  return (bits.match(/.{1,5}/g) ?? []).map((x) => ALPHABET[Number.parseInt(x.padEnd(5, '0'), 2)]).join('');
}
function fromBase32(text: string) {
  const bits = [...text].map((c) => ALPHABET.indexOf(c).toString(2).padStart(5, '0')).join('');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((x) => Number.parseInt(x, 2)));
}

export const newSecret = () => base32(randomBytes(20));

export function codeAt(secret: string, step: number) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', fromBase32(secret)).update(counter).digest();
  return String((mac.readUInt32BE(mac.at(-1)! & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
export const stepNow = (now = Date.now()) => Math.floor(now / STEP);

/** Zeitschritt, zu dem der Code gehört. Die Uhr des Handys darf einen Schritt abweichen. */
export function matchingStep(secret: string, code: string, now = stepNow()) {
  if (!/^\d{6}$/.test(code)) return undefined;
  return [now, now - 1, now + 1].find((s) => timingSafeEqual(Buffer.from(codeAt(secret, s)), Buffer.from(code)));
}

const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
/** Ersatzcodes für ein verlorenes Handy, etwa „k7mw2-x9pqa“ */
export const newRecoveryCodes = () =>
  Array.from({ length: 8 }, () => Array.from({ length: 10 }, (_, i) => (i === 5 ? '-' : '') + LETTERS[randomInt(LETTERS.length)]).join(''));
export const plainRecoveryCode = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');
