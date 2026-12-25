/**
 * Legt auf einem Testserver ein Konto mit fertigem Passwort an oder gibt ihm ein neues.
 * Den Beispielkunden legt es dazu an, falls er fehlt.
 */
import { randomInt } from 'node:crypto';
import { AuthService } from './auth.service';
import { Config } from './config';
import { PlansService } from './plans.service';
import { openData } from './settings';

const [login = 'test', name = 'Test'] = process.argv.slice(2);
const config = Config.from();
if (!config.server || config.secondRequired) {
  console.error('Das geht nur auf einem Testserver mit INFRADESK_SECOND_FACTOR=off.');
  process.exit(1);
}
const DEMO = 'Beispielkunde';
const { db } = await openData();
const auth = new AuthService(db, config);
const by = { name: 'Server' };
const account = (await auth.accounts()).find((a) => a.login?.toLowerCase() === login.toLowerCase());
if (account?.second) await auth.resetSecond(by.name, account.id);
const { token } = account ? await auth.renewInvite(by.name, account.id) : await auth.createAccount(by, { name, login, admin: true, disabled: false, roles: {} });
// Ohne Zeichen, die man leicht verwechselt
const letters = 'abcdefghjkmnpqrstuvwxyz23456789';
const password = Array.from({ length: 3 }, () => Array.from({ length: 5 }, () => letters[randomInt(letters.length)]).join('')).join('-');
await auth.acceptInvite(token, password);
const user = (await auth.accounts()).find((a) => a.login === (account?.login ?? login))!;
const plans = new PlansService(db);
if (!(await plans.tenants({ ...user, admin: true })).some((t) => t.name === DEMO)) await plans.createTenant(user, DEMO, 'demo');
console.log(`${config.url!.origin}\nAnmeldename: ${login}\nPasswort: ${password}`);
await db.close();
