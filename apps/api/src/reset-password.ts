/** Hilft, wenn der einzige Administrator sein Passwort vergessen hat. Braucht Zugriff auf diesen Computer. */
import { AuthService } from './auth.service';
import { HOST, isFree, openData, port } from './settings';

const wanted = process.argv[2]?.toLowerCase();
if (!process.env.DATABASE_URL && !(await isFree(HOST, port))) {
  console.error('Bitte InfraDesk zuerst beenden.');
  process.exit(1);
}
const { db } = await openData();
const auth = new AuthService(db);
const accounts = (await auth.accounts()).filter((a) => a.login && !a.disabled);
const account = accounts.find((a) => a.login!.toLowerCase() === wanted);
if (!(await auth.active())) console.log('Die Anmeldung ist noch nicht eingerichtet, es gibt kein Passwort.');
else if (account) {
  const { token } = await auth.renewInvite('Dieser Computer', account.id);
  console.log(`InfraDesk starten und diesen Link öffnen, um ein neues Passwort zu wählen:\nhttp://localhost:${port}/#einladung=${token}`);
} else console.log(`Bitte einen Anmeldenamen angeben: ${accounts.map((a) => a.login).join(', ')}`);
await db.close();
