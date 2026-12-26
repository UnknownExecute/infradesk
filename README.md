# InfraDesk

Bildet die IT einer Firma grafisch ab: Räume, Arbeitsplätze, Schränke, Geräte, Verkabelung und Wartung. Für mehrere Kunden, deren Daten in der Datenbank streng getrennt sind.

InfraDesk läuft lokal auf einem Computer und antwortet nur diesem Computer. Für mehrere Leute gibt es ein [Paket für einen Server](server/README.md).

## Starten

Voraussetzung ist Node.js ab 22.12. Docker ist nicht nötig.

- Windows: Doppelklick auf `InfraDesk starten.cmd`
- Sonst: `pnpm install`, dann `pnpm start`

Die Oberfläche liegt unter http://localhost:5190.

## Daten

Die Daten liegen in `data/db`, einer eingebetteten PostgreSQL-Datenbank (PGlite). Für eine Sicherung InfraDesk beenden und den Ordner `data` kopieren. Einzelne Kunden lassen sich im Menü samt Fotos und Dokumenten als Datei sichern und laden.

| Variable | Bedeutung |
| --- | --- |
| `PORT` | Port des Dienstes, sonst 5190 |
| `INFRADESK_DATA` | anderer Ordner für die Datenbank |
| `INFRADESK_URL`, `INFRADESK_HOST` | nur für den Betrieb auf einem Server |
| `DATABASE_URL` | PostgreSQL-Server (ab 16) statt der eingebetteten Datenbank. Der Benutzer braucht das Recht `CREATEROLE`. |

## Anmeldung und Rechte

Ohne Anmeldung arbeitet jeder an diesem Computer mit allen Daten. Im Menü oben rechts unter „Anmeldung einrichten“ wählst du Anmeldename und Passwort und wirst Administrator. Danach geht nichts mehr ohne Passwort, ausschalten lässt sich das nicht.

- Unter „Benutzer und Rechte“ legst du Benutzer an und bestimmst je Kunde „ansehen“ oder „bearbeiten“. Kunden ohne Recht sieht der Benutzer nicht. Kunden, Benutzer, KI-Zugriff und Netzwerkscans verwalten nur Administratoren.
- Neue Benutzer wählen ihr Passwort über einen Link, der einmal und sieben Tage gilt.
- Nach 12 Stunden ohne Nutzung oder nach 14 Tagen ist eine neue Anmeldung nötig. Fünf falsche Passwörter führen zu einer Wartezeit.
- Unter „Dein Konto“ richtet jeder einen zweiten Faktor mit einer Authenticator-App ein. Auf einem Server ist er Pflicht.
- Anmeldungen und geänderte Rechte stehen im Zugriffsprotokoll.

### Mit dem Firmenkonto anmelden (SSO)

Unter „Benutzer und Rechte“, „Anmeldung über SSO“ richtet ein Administrator Anbieter für OpenID Connect ein, zum Beispiel Microsoft 365 (Entra ID) oder Keycloak. Auch mehrere gleichzeitig gehen. Dort steht auch die Umleitungs-Adresse, die der Anbieter braucht.

- Wer hinein darf, bestimmst weiter du: Ein Benutzer verbindet sein Firmenkonto über seinen Einladungslink oder, wenn er schon ein Passwort hat, unter „Dein Konto“. InfraDesk verbindet nie von selbst anhand der E-Mail-Adresse, weil sie sich bei manchen Anbietern frei wählen lässt.
- Die Anmeldung mit Passwort bleibt möglich. Mindestens ein Administrator muss ein Passwort haben, damit ihr bei einem Ausfall des Anbieters noch hineinkommt.
- Prüft der Anbieter den zweiten Faktor, kreuzt du das an, und InfraDesk fragt nicht noch einmal.
- Über SSO ist nach höchstens 12 Stunden eine neue Anmeldung nötig. Ein beim Anbieter gesperrtes Konto ist spätestens dann draußen. Schlüssel für KI-Programme gelten weiter, bis der Benutzer auch in InfraDesk gesperrt ist.
- Microsoft nimmt als Umleitung nur `https://` oder `http://localhost` an. Ein Client-Geheimnis läuft dort ab, dann trägst du beim Anbieter in InfraDesk ein neues ein.
- Klappt eine Anmeldung nicht, steht der Grund im Zugriffsprotokoll.

Kommt der einzige Administrator nicht mehr hinein: InfraDesk beenden, im Ordner von InfraDesk `npx pnpm@10.28.0 reset-password <Anmeldename>` ausführen und nach dem Start den angezeigten Link öffnen. Das entfernt auch seinen zweiten Faktor.

## Kabel stecken

Im Raumplan ziehst du das Kabel mit der Maus von der Netzwerkdose zum Arbeitsplatz. Umgekehrt geht es am Steckersymbol des ausgewählten Möbels, im Modus „Einrichten“ auch bei der Dose. Im Schrank ziehst du von Port zu Port.

## Fotos, Bericht und Etiketten

- **Fotos und Dokumente** legst du in den Details von Geräten, Schränken, Möbeln und Standorten ab, Allgemeines zur Firma unter „Doku“. Fotos werden auf 2000 Pixel verkleinert, der Aufnahmeort fällt dabei weg. Andere Dateien dürfen 25 MB groß sein. Gelöschtes lässt sich zurückholen, solange die Seite offen ist, der Inhalt verschwindet nach sieben Tagen beim nächsten Hochladen oder Löschen endgültig.
- **Bericht**: Unter „Doku“ entsteht die Dokumentation eines Kunden als PDF. Du wählst, welche Kapitel hineinkommen. Fotos über zusammen 80 MB lässt der Bericht weg und nennt ihre Anzahl.
- **QR-Etiketten** für Schränke und Geräte, auf A4-Bögen oder für Etikettendrucker. Ein Scan öffnet das Objekt, nach der Anmeldung. Im Code stehen nur die Adresse von InfraDesk und Kennungen. Ändert sich die Adresse, müssen die Etiketten neu gedruckt werden.

## Standorte und Tunnel

Unter „Standorte“ liegen alle Standorte eines Kunden mit Firewalls, Internetanschlüssen und Tunneln, wahlweise als Schema oder auf der Karte. Einen Tunnel ziehst du von Firewall zu Firewall. Den Raumplan öffnest du im Schema mit einem Klick auf den kleinen Grundriss, auf der Karte mit einem Doppelklick auf den Standort. Dort führen die Tunnel zum anderen Standort. „Ausfall durchspielen“ geht auch für Firewalls, Tunnel und Anschlüsse. Gleiche IP-Bereiche an verbundenen Standorten werden gemeldet.

Den Zustand eines Tunnels trägst du selbst ein. Passwörter und Schlüssel gehören nicht in InfraDesk.

Die Karte lädt ihre Bilder von [OpenStreetMap](https://www.openstreetmap.org/copyright), sobald du sie öffnest. OpenStreetMap sieht dabei, welcher Ausschnitt geladen wird. Eine Adresse geht erst dorthin, wenn du „Auf der Karte finden“ drückst. Ohne Internet bleibt das Schema voll nutzbar.

## KI anbinden

Im Menü oben rechts unter „KI-Zugriff“ legst du je Kunde fest, was die KI darf. Voreinstellung ist „Aus“. Dort steht auch, wie sich Claude Desktop und Claude Code verbinden (MCP unter `/mcp`).

Ist die Anmeldung eingerichtet, braucht jedes KI-Programm einen eigenen Schlüssel aus diesem Fenster. Es darf dann höchstens so viel wie der Benutzer, dem der Schlüssel gehört.

Die KI liest Plan, Kabelwege, Ausfälle und Wartungen. Umbauten legt sie als Vorschlag an, den du in der Vorschau ansiehst und übernimmst oder ablehnst. Hat sich der Plan an derselben Stelle inzwischen geändert, wird der Vorschlag nicht übernommen.

## Dienste

Auf Servern und Speichern lassen sich Betriebssystem, VMs, Container und Dienste eintragen, mit Version, Adresse, Verantwortlichen, Sicherung und Abhängigkeiten. „Ausfall durchspielen“ nennt auch betroffene Dienste. Ob eine Version noch Sicherheitsupdates bekommt, kommt von [endoflife.date](https://endoflife.date). Dorthin geht nur der Name des Produkts.

## Sicherheit und Nachweise

Unter „Wartung“ gibt es wiederkehrende Sicherheitsaufgaben mit Checklisten, angelehnt an Anhang A der ISO/IEC 27001:2022. Abgeschlossene Wartungen bleiben mit Schritten, Ergebnis und Person erhalten, auch wenn das Gerät entfernt wird, und lassen sich drucken. Mängel erzeugen eine Folgeaufgabe.

## Netzwerkscan

Unter „Geräte“, „Im Netz gefunden“. Auf einem Server läuft der Scan über das [Programm beim Kunden](#programm-beim-kunden). Er sucht in privaten Netzen bis 1024 Adressen über Ping, bekannte Ports und MAC-Adressen und vergleicht die Funde mit dem Plan. Der Plan ändert sich nur, wenn du einen Fund übernimmst.

## Anbindungen

Unter „Geräte“, „Anbindungen“ holt InfraDesk, was Geräte über sich selbst sagen, und vergleicht es mit dem Plan. Je Kunde richtet ein Administrator nur ein, was es dort gibt.

| | Was kommt | Zugang |
| --- | --- | --- |
| Proxmox | Server mit Version, VMs und Container mit IP-Adresse und Betriebssystem | API-Token mit der Rolle PVEAuditor |
| OPNsense | Version, IPsec- und WireGuard-Tunnel | API-Schlüssel eines eigenen Benutzers |
| FortiGate | Version, Seriennummer, IPsec-Tunnel | REST API Admin, nur lesend |
| Omada Controller | Switches, Access Points und Router mit Firmware | Open API mit „Client Credentials“, Rolle nur zum Ansehen |
| Docker | Container mit Version und Port | keiner: Befehl auf dem Server ausführen, Ausgabe einfügen |

- Je Anbindung stellst du ein, wie oft InfraDesk selbst abruft, von alle 5 Minuten bis einmal am Tag oder nur auf Knopfdruck.
- InfraDesk ruft nur Adressen zum Lesen auf und ändert nichts an den Geräten. Der Plan ändert sich erst mit „Übernehmen“, gelöscht wird dabei nie etwas.
- Betriebssystem und IP-Adresse einer VM kennt Proxmox nur, wenn in ihr der QEMU Guest Agent läuft.
- Die Zugänge liegen verschlüsselt in der Datenbank und werden nie wieder angezeigt. Der Schlüssel dafür liegt in `data/db.key`, auf einem Server in `INFRADESK_SECRET`.
- Selbst ausgestellte Zertifikate bestätigst du einmal anhand des Fingerabdrucks. Meldet sich später ein anderes, schickt InfraDesk nichts dorthin.
- Der Computer oder Server mit InfraDesk muss die Geräte erreichen, zum Beispiel über VPN, oder ein Programm beim Kunden übernimmt das.
- Verwaltet ein Omada Controller mehrere Standorte, wählst du die dieses Kunden aus. Die anderen werden nicht abgerufen.

## Programm beim Kunden

Steht InfraDesk auf einem Server, erreicht es die Netze der Kunden nicht. Dafür gibt es ein kleines Programm, das auf einem Rechner beim Kunden läuft, der immer an ist. Ein Administrator legt es unter „Geräte“, „Anbindungen“ an und bekommt den fertigen Befehl für Docker, Linux oder Windows.

- Es fragt von sich aus bei InfraDesk nach Arbeit. Beim Kunden muss kein Port offen sein, nur HTTPS nach außen.
- Es kann nur, was in `apps/api/src/jobs.ts` steht: private Netze absuchen, Ports prüfen und die Geräte der Anbindungen auslesen. Es ändert nichts und speichert nichts.
- Sein Schlüssel gilt nur für diesen Kunden und nur für diese Aufgaben. „Neuer Schlüssel“ sperrt den alten sofort.
- Die Zugänge zu den Geräten bleiben verschlüsselt auf dem Server. Das Programm bekommt sie nur für den einzelnen Abruf, über HTTPS.
- Mit Docker holt es bei jedem Start die Version, die zum Server passt: `docker restart infradesk-programm`. Sonst die Datei neu herunterladen.

## Warnungen

Die Glocke oben rechts zeigt je Kunde, was gerade nicht stimmt, die Kundenliste zählt mit.

| Was | Woher |
| --- | --- |
| Tunnel getrennt, Gerät nicht verbunden, VM oder Container stehen geblieben | Anbindungen |
| Anbindung oder Programm beim Kunden antwortet nicht | InfraDesk selbst, Anbindungen ab dem zweiten Fehlschlag |
| Dienst antwortet nicht | Programm beim Kunden prüft alle 5 Minuten Dienste mit IP-Adresse und Port. Gemeldet wird nur, was schon einmal geantwortet hat. |
| Keine Sicherheitsupdates mehr, oder nur noch 30 Tage | Dienste im Plan |
| Wartung überfällig oder in den nächsten 7 Tagen fällig | Wartung |

„Stumm“ blendet eine Warnung aus, bis sie behoben ist und neu auftritt. Warnungen stehen nur in InfraDesk, es verschickt keine Nachrichten.

## Entwickeln

```
pnpm dev          # Oberfläche http://localhost:5180, Dienst auf 5190
pnpm typecheck
pnpm test         # Modell und Dienst
pnpm test:e2e     # Klicktests; einmalig vorher: pnpm --filter @infradesk/web exec playwright install chromium
```

Mit `TEST_DATABASE_URL` laufen die Tests des Dienstes gegen einen PostgreSQL-Server. Jede Testdatei legt dort eine eigene Datenbank an.

## Aufbau

- `packages/model`: Datenmodell, Gerätebibliothek, Kabelverfolgung, Prüfregeln und Bauanweisungen der KI (`operations.ts`). Oberfläche und Dienst nutzen denselben Code.
- `apps/api`: Dienst mit NestJS. `db.ts` trennt die Kunden per Row Level Security, `auth.guard.ts` prüft jede Anfrage (`@Need` nennt je Adresse das nötige Recht, ohne ist sie gesperrt), `plans.service.ts` speichert, protokolliert und verwaltet Vorschläge, `scan.service.ts` sucht im Netz, `sso.service.ts` meldet über OpenID Connect an, `connections.service.ts` verwaltet Anbindungen, `readers.ts` liest die Geräte aus, `watch.service.ts` ruft regelmäßig ab und führt die Warnungen (Regeln in `packages/model/src/alerts.ts`), `agents.service.ts` vergibt Arbeit an die Programme beim Kunden, `agent.ts` ist dieses Programm, `jobs.ts` enthält, was dort und hier im Netz läuft, `files.service.ts` verwahrt Fotos und Dokumente in der Datenbank, `report/` zeichnet Bericht und Etiketten, `support.service.ts` fragt nach Sicherheitsupdates, `mcp.ts` enthält die Werkzeuge der KI, `mcp-stdio.mjs` verbindet Claude Desktop.
- `apps/web`: Oberfläche mit React. `model/store.ts` hält den Plan, `model/sync.ts` gleicht ihn mit dem Dienst ab.

Gespeichert wird Objekt für Objekt. Jede Änderung nennt die Version, auf der sie beruht. Hat jemand das Objekt inzwischen geändert, lehnt der Dienst sie ab, statt etwas zu überschreiben.

Neues Gerät: Eintrag in `packages/model/src/catalog.ts` mit Ports und Positionen, die Frontblende entsteht daraus.

## Tasten

`Strg K` Suche, `Strg Z` / `Strg Y` rückgängig und wiederholen, `R` drehen, `Entf` löschen, Pfeiltasten verschieben, `Esc` Auswahl aufheben oder Schrank verlassen.
