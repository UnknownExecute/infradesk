# InfraDesk

Bildet die IT einer Firma grafisch ab: Räume, Arbeitsplätze, Schränke, Geräte, Verkabelung und Wartung. Für mehrere Kunden, deren Daten in der Datenbank streng getrennt sind.

Stand: **Stufe 2**. InfraDesk läuft lokal auf einem Computer. Es gibt noch keine Anmeldung, deshalb antwortet der Dienst nur diesem Computer.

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

## KI anbinden

Im Menü oben rechts unter „KI-Zugriff“ legst du je Kunde fest, was die KI darf. Voreinstellung ist „Aus“. Dort steht auch, wie sich Claude Desktop und Claude Code verbinden (MCP unter `/mcp`).

Die KI liest Plan, Kabelwege, Ausfälle und Wartungen. Umbauten legt sie als Vorschlag an, den du in der Vorschau ansiehst und übernimmst oder ablehnst. Hat sich der Plan an derselben Stelle inzwischen geändert, wird der Vorschlag nicht übernommen.

## Entwickeln

```
pnpm dev          # Oberfläche http://localhost:5180, Dienst auf 5190
pnpm typecheck
pnpm test         # Modell und Dienst
pnpm test:e2e     # Klicktests; einmalig vorher: pnpm --filter @infradesk/web exec playwright install chromium
```

Mit `TEST_DATABASE_URL` laufen die Tests des Dienstes gegen einen PostgreSQL-Server mit leerer Datenbank.

## Aufbau

- `packages/model`: Datenmodell, Gerätebibliothek, Kabelverfolgung, Prüfregeln und Bauanweisungen der KI (`operations.ts`). Oberfläche und Dienst nutzen denselben Code.
- `apps/api`: Dienst mit NestJS. `db.ts` trennt die Kunden per Row Level Security, `plans.service.ts` speichert, protokolliert und verwaltet Vorschläge, `mcp.ts` enthält die Werkzeuge der KI, `mcp-stdio.mjs` verbindet Claude Desktop.
- `apps/web`: Oberfläche mit React. `model/store.ts` hält den Plan, `model/sync.ts` gleicht ihn mit dem Dienst ab.

Gespeichert wird Objekt für Objekt. Jede Änderung nennt die Version, auf der sie beruht. Hat jemand das Objekt inzwischen geändert, lehnt der Dienst sie ab, statt etwas zu überschreiben.

Neues Gerät: Eintrag in `packages/model/src/catalog.ts` mit Ports und Positionen, die Frontblende entsteht daraus.

## Geplant

Dienste auf Servern, Wartung nach ISO 27001, Netzwerkscan, Anbindungen wie Omada und Proxmox. Vor dem Betrieb auf einem Server kommen Anmeldung (Keycloak) und Docker dazu.

## Tasten

`Strg K` Suche, `Strg Z` / `Strg Y` rückgängig und wiederholen, `R` drehen, `Entf` löschen, Pfeiltasten verschieben, `Esc` Auswahl aufheben oder Schrank verlassen.
