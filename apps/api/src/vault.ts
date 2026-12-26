import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Verschlüsselt die Zugänge zu Geräten. Der Schlüssel liegt außerhalb der Datenbank,
 * damit eine Sicherung allein keine Zugänge verrät.
 */
export class Vault {
  private constructor(private readonly key?: Buffer) {}

  static from(secret: string | undefined) {
    if (!secret) return new Vault();
    if (secret.length < 32) throw new Error('INFRADESK_SECRET braucht mindestens 32 Zeichen, zum Beispiel mit: openssl rand -hex 32');
    return new Vault(createHash('sha256').update(secret).digest());
  }
  /** Auf dem eigenen Computer entsteht der Schlüssel beim ersten Start von selbst. */
  static file(path: string) {
    if (!existsSync(path)) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
    }
    return Vault.from(readFileSync(path, 'utf8').trim());
  }
  static random() {
    return new Vault(randomBytes(32));
  }

  get ready() {
    return !!this.key;
  }

  /** `context` bindet den Inhalt an seinen Platz. Anderswo eingesetzt, lässt er sich nicht lesen. */
  seal(text: string, context: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key!, iv).setAAD(Buffer.from(context));
    const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
  }
  /** undefined, wenn der Schlüssel nicht passt */
  open(sealed: string, context: string): string | undefined {
    const raw = Buffer.from(sealed, 'base64');
    try {
      const cipher = createDecipheriv('aes-256-gcm', this.key!, raw.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(context)).setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([cipher.update(raw.subarray(28)), cipher.final()]).toString('utf8');
    } catch {
      return undefined;
    }
  }
}
