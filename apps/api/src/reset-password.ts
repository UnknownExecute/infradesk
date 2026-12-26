/**
 * Erstellt einen Link, um ein Passwort zu wählen. Hilft, wenn der einzige Administrator nicht mehr hineinkommt,
 * und legt auf einem Server den ersten an. Braucht Zugriff auf den Computer, auf dem InfraDesk läuft.
 */
import { AuthService } from './auth.service';
import { Config } from './config';
import { HOST, isFree, openData, port } from './settings';

const [wanted, name] = process.argv.slice(2);
if (!process.env.DATABASE_URL && !(await isFree(HOST, port))) {
  console.error('Bitte InfraDesk zuerst beenden.');
  process.exit(1);
}
const config = Config.from();
const { db } = await openData();
const auth = new AuthService(db, config);
const show = (token: string) => console.log(`Diesen Link öffnen, um ein Passwort zu wählen${config.server ? '' : ' (InfraDesk vorher starten)'}:\n${config.url?.origin ?? `http://localhost:${port}`}/#einladung=${token}`);

const accounts = (await auth.accounts()).filter((a) => a.login && !a.disabled);
const account = accounts.find((a) => a.login!.toLowerCase() === wanted?.toLowerCase());
if (!(await auth.active())) console.log('Die Anmeldung ist noch nicht eingerichtet, es gibt kein Passwort.');
else if (account) {
  if (account.second) await auth.resetSecond('Dieser Computer', account.id);
  show((await auth.renewInvite('Dieser Computer', account.id)).token);
} else if (wanted && name && !accounts.some((a) => a.ready)) show((await auth.createFirst(name, wanted)).token);
else if (accounts.length) console.log(`Bitte einen Anmeldenamen angeben: ${accounts.map((a) => a.login).join(', ')}`);
else console.log('Bitte Anmeldename und Name angeben, zum Beispiel: eva "Eva Muster"');
await db.close();
