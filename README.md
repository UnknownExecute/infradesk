# InfraDesk

Bildet die IT einer Firma grafisch ab: Räume, Arbeitsplätze, Schränke, Geräte, Verkabelung und Wartung. Für mehrere Kunden, deren Daten in der Datenbank streng getrennt sind.

Stand: **Stufe 5**. InfraDesk läuft lokal auf einem Computer. Es gibt noch keine Anmeldung, deshalb antwortet der Dienst nur diesem Computer.

## Starten

Voraussetzung ist Node.js ab 22.12. Docker ist nicht nötig.

- Windows: Doppelklick auf `InfraDesk starten.cmd`
- Sonst: `pnpm install`, dann `pnpm start`

Die Oberfläche liegt unter http://localhost:5190.

## Daten

Die Daten liegen in `data/db`, einer eingebetteten PostgreSQL-Datenbank (PGlite). Für eine Sicherung InfraDesk beenden und den Ordner `data` kopieren. Einzelne Kunden lassen sich im Menü als Datei sichern und laden.

| Variable | Bedeutung |
| --- | --- |
| `PORT` | Port des Dienstes, sonst 5190 |
| `INFRADESK_DATA` | anderer Ordner für die Datenbank |
| `DATABASE_URL` | PostgreSQL-Server (ab 16) statt der eingebetteten Datenbank. Der Benutzer braucht das Recht `CREATEROLE`. |

## Kabel stecken

Im Raumplan ziehst du das Kabel mit der Maus von der Netzwerkdose zum Arbeitsplatz. Umgekehrt geht es am Steckersymbol des ausgewählten Möbels, im Modus „Einrichten“ auch bei der Dose. Im Schrank ziehst du von Port zu Port.

## Standorte und Tunnel

Unter „Standorte“ liegen alle Standorte eines Kunden mit Firewalls, Internetanschlüssen und Tunneln, wahlweise als Schema oder auf der Karte. Einen Tunnel ziehst du von Firewall zu Firewall. Den Raumplan öffnest du im Schema mit einem Klick auf den kleinen Grundriss, auf der Karte mit einem Doppelklick auf den Standort. Dort führen die Tunnel zum anderen Standort. „Ausfall durchspielen“ geht auch für Firewalls, Tunnel und Anschlüsse. Gleiche IP-Bereiche an verbundenen Standorten werden gemeldet.

Den Zustand eines Tunnels trägst du selbst ein. Passwörter und Schlüssel gehören nicht in InfraDesk.

Die Karte lädt ihre Bilder von [OpenStreetMap](https://www.openstreetmap.org/copyright), sobald du sie öffnest. OpenStreetMap sieht dabei, welcher Ausschnitt geladen wird. Eine Adresse geht erst dorthin, wenn du „Auf der Karte finden“ drückst. Ohne Internet bleibt das Schema voll nutzbar.

## KI anbinden

Im Menü oben rechts unter „KI-Zugriff“ legst du je Kunde fest, was die KI darf. Voreinstellung ist „Aus“. Dort steht auch, wie sich Claude Desktop und Claude Code verbinden (MCP unter `/mcp`).

Die KI liest Plan, Kabelwege, Ausfälle und Wartungen. Umbauten legt sie als Vorschlag an, den du in der Vorschau ansiehst und übernimmst oder ablehnst. Hat sich der Plan an derselben Stelle inzwischen geändert, wird der Vorschlag nicht übernommen.

## Dienste

Auf Servern und Speichern lassen sich Betriebssystem, VMs, Container und Dienste eintragen, mit Version, Adresse, Verantwortlichen, Sicherung und Abhängigkeiten. „Ausfall durchspielen“ nennt auch betroffene Dienste. Ob eine Version noch Sicherheitsupdates bekommt, kommt von [endoflife.date](https://endoflife.date). Dorthin geht nur der Name des Produkts.

## Sicherheit und Nachweise

Unter „Wartung“ gibt es wiederkehrende Sicherheitsaufgaben mit Checklisten, angelehnt an Anhang A der ISO/IEC 27001:2022. Abgeschlossene Wartungen bleiben mit Schritten, Ergebnis und Person erhalten, auch wenn das Gerät entfernt wird, und lassen sich drucken. Mängel erzeugen eine Folgeaufgabe.

## Netzwerkscan

Unter „Geräte“, „Im Netz gefunden“. Sucht in privaten Netzen bis 1024 Adressen über Ping, bekannte Ports und MAC-Adressen und vergleicht die Funde mit dem Plan. Der Plan ändert sich nur, wenn du einen Fund übernimmst.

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
- `apps/api`: Dienst mit NestJS. `db.ts` trennt die Kunden per Row Level Security, `plans.service.ts` speichert, protokolliert und verwaltet Vorschläge, `scan.service.ts` sucht im Netz, `support.service.ts` fragt nach Sicherheitsupdates, `mcp.ts` enthält die Werkzeuge der KI, `mcp-stdio.mjs` verbindet Claude Desktop.
- `apps/web`: Oberfläche mit React. `model/store.ts` hält den Plan, `model/sync.ts` gleicht ihn mit dem Dienst ab.

Gespeichert wird Objekt für Objekt. Jede Änderung nennt die Version, auf der sie beruht. Hat jemand das Objekt inzwischen geändert, lehnt der Dienst sie ab, statt etwas zu überschreiben.

Neues Gerät: Eintrag in `packages/model/src/catalog.ts` mit Ports und Positionen, die Frontblende entsteht daraus.

## Geplant

Anbindungen wie Omada und Proxmox. Vor dem Betrieb auf einem Server kommen Anmeldung (Keycloak) und Docker dazu.

## Tasten

`Strg K` Suche, `Strg Z` / `Strg Y` rückgängig und wiederholen, `R` drehen, `Entf` löschen, Pfeiltasten verschieben, `Esc` Auswahl aufheben oder Schrank verlassen.
