# InfraDesk auf einem Server

Diese Anleitung richtet InfraDesk mit PostgreSQL, HTTPS und täglicher Sicherung ein. Alle Befehle laufen auf dem Server im Ordner `server`.

## Was du brauchst

- Linux-Server mit Docker und dem Compose-Plugin, als Richtwert 2 Kerne, 4 GB Arbeitsspeicher und 40 GB Platz
- Eine Domain oder Subdomain, deren DNS-Eintrag auf den Server zeigt
- Ports 80 und 443 offen. SSH am besten nur mit Schlüssel und nur aus eurem Netz.

## Einrichten

1. Den ganzen Ordner von InfraDesk auf den Server kopieren, ohne `node_modules` und ohne `data`.
2. Einstellungen anlegen: `cp .env.example .env`, dann Domain und ein Datenbankpasswort eintragen. Danach `chmod 600 .env`.
3. Starten: `docker compose up -d --build`. Das HTTPS-Zertifikat holt sich der Webserver selbst.
4. Den ersten Administrator anlegen, mit Anmeldename und Name:

   ```
   docker compose exec app node --import tsx src/reset-password.ts dominik "Dominik"
   ```

   Den angezeigten Link öffnen, Passwort wählen und die Authenticator-App verbinden. Der zweite Faktor ist auf dem Server für alle Pflicht.

## Daten vom PC mitnehmen

Auf dem PC je Kunde im Menü „Als Datei sichern“, auf dem Server den Kunden anlegen und „Sicherung laden“. Der Plan kommt samt Fotos und Dokumenten vollständig mit, das Protokoll der bisherigen Änderungen und die Benutzer nicht.

## Mit dem Firmenkonto anmelden (SSO)

In `.env` muss `SECRET` gesetzt sein, damit das Client-Geheimnis verschlüsselt gespeichert wird. Danach geht alles in InfraDesk unter „Benutzer und Rechte“, „Anmeldung über SSO“. Der Server muss den Anbieter erreichen können. Hat ein eigener Keycloak ein selbst ausgestelltes Zertifikat, braucht der Dienst dessen Zertifizierungsstelle über `NODE_EXTRA_CA_CERTS`. Auf dem Testserver ohne HTTPS geht ein Keycloak im eigenen Netz, Microsoft 365 nicht.

## Sicherung

Jeden Tag entsteht eine Datei im Ordner `sicherungen`, ältere als `KEEP_DAYS` Tage werden gelöscht. **Kopiere den Ordner täglich an einen zweiten Ort**, zum Beispiel auf ein NAS, das die Dateien per SSH abholt. Lesen darf sie nur `root`. Sonst sind bei einem Ausfall des Servers auch die Sicherungen weg. Die Dateien enthalten alle Kundendaten samt Fotos und Dokumenten und gehören verschlüsselt aufbewahrt.

- Sofort sichern: `docker compose exec backup sh /backup.sh once`
- Ob es klappt, steht in: `docker compose logs backup`

Zurückspielen ersetzt alle Daten auf dem Server:

```
docker compose stop app
docker compose exec backup sh -c 'pg_restore --clean --if-exists --no-owner --single-transaction --exit-on-error --dbname=infradesk /sicherungen/DATEI.dump'
docker compose start app
```

Auf einem neuen Server vorher einmal wie oben einrichten und starten. Probiere das Zurückspielen mindestens einmal im Jahr aus und trage es in InfraDesk als Nachweis ein.

## Aktualisieren

Vorher sofort sichern. Dann die neuen Dateien über die alten kopieren, `.env` und `sicherungen` bleiben. Danach `docker compose build --pull`, `docker compose pull --ignore-buildable` und `docker compose up -d`. Das auch ohne neue Version etwa monatlich machen, damit Webserver, Datenbank und Node.js Sicherheitsupdates bekommen.

## Wenn etwas nicht geht

- Meldungen ansehen: `docker compose logs app web`
- Kein Zertifikat: Zeigt die Domain auf den Server, und sind Port 80 und 443 offen?
- Administrator ausgesperrt: Befehl aus Schritt 4 mit dem vorhandenen Anmeldenamen. Er entfernt auch den zweiten Faktor dieses Benutzers.

## Nur zum Testen, ohne Domain

Neben anderen Projekten und ohne offene Ports geht es mit `compose.test.yaml`. Es lauscht ohne weitere Angabe nur auf `127.0.0.1` und braucht höchstens 2,3 GB Arbeitsspeicher. In `.env` reichen `DB_PASSWORD`, für Anbindungen `SECRET` und bei Bedarf `PORT` (sonst 5290).

```
docker compose -f compose.test.yaml up -d --build
docker compose -f compose.test.yaml exec app node --import tsx src/test-account.ts test "Test"
```

Der zweite Befehl legt ein Testkonto als Administrator an und zeigt sein Passwort. Dazu kommt ein Kunde mit Beispieldaten. Hat das Konto schon ein Passwort, bekommt es ein neues. Der zweite Faktor ist hier freiwillig (`INFRADESK_TEST: on`), das geht nur mit localhost oder einer privaten IP-Adresse.

Es gibt zwei Wege zum Browser.

**Direkt im eigenen Netz oder VPN:** In `.env` die private IP-Adresse des Servers als `ADDRESS` eintragen, zum Beispiel `ADDRESS=10.0.1.5`, dann `up -d`. InfraDesk ist unter `http://10.0.1.5:5290` erreichbar, auch für andere im selben Netz. Es gibt kein HTTPS, deshalb hier keine echten Kundendaten und keine Zugänge zu echten Geräten eintragen.

**Über einen SSH-Tunnel, ohne `ADDRESS`:** Auf dem eigenen Computer den Tunnel öffnen und das Fenster offen lassen, dann http://localhost:5290 aufrufen. Der Port muss auf beiden Seiten gleich sein:

```
ssh -N -L 5290:127.0.0.1:5290 benutzer@server
```

## Was auf dem Server anders ist

Der Server steht nicht im Netz des Kunden. Netzwerkscan und „Erreichbarkeit prüfen“ gehen deshalb nur mit dem Programm beim Kunden, siehe [README](../README.md#programm-beim-kunden). Anbindungen, die der Server selbst erreicht, brauchen es nicht. Neue Anbindungen ruft er alle 15 Minuten ab, solange nichts anderes eingestellt ist.
