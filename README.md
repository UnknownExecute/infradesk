# InfraDesk

Bildet die IT einer Firma grafisch ab: Räume, Arbeitsplätze, Schränke, Geräte, Verkabelung und Wartung.

Stand: **Prototyp**. Es gibt noch keinen Server. Alle Daten liegen im Browser (localStorage) und lassen sich als JSON-Datei sichern und laden. Die Beispielfirma ist erfunden.

## Starten

Ohne Installation: `InfraDesk.html` per Doppelklick öffnen (entsteht mit `pnpm build:single` unter `apps/web/dist-single/index.html`).

Für die Entwicklung (Node ab 22.12, pnpm 10):

```
pnpm install
pnpm dev          # http://localhost:5180
```

Die per Doppelklick geöffnete Datei und der Entwicklungsserver haben getrennte Daten.

## Prüfen

```
pnpm typecheck
pnpm test         # Kabelverfolgung, Ausfall, Beispieldaten
pnpm test:e2e     # Klicktests im Browser; einmalig vorher: pnpm --filter @infradesk/web exec playwright install chromium
```

## Aufbau

- `apps/web/src/model`: Datenmodell, Gerätebibliothek, Kabelverfolgung (`graph.ts`), Zustand und Aktionen (`store.ts`)
- `apps/web/src/plan`: Raumplan und Raumdesigner (Maße in cm)
- `apps/web/src/rack`: Schrankansicht und gezeichnete Frontblenden (Maße in mm)
- `apps/web/src/panels`, `views`: Detailfeld, Dialoge, Tabellen

Neues Gerät: Eintrag in `catalog.ts` mit Ports und Positionen, die Frontblende entsteht daraus.

## Geplant

API mit NestJS und PostgreSQL, Anmeldung über Keycloak, Dateien in SeaweedFS, alles in Docker. Danach der Abgleich mit dem Omada Controller.

## Tasten

`Strg K` Suche, `Strg Z` / `Strg Y` rückgängig und wiederholen, `R` drehen, `Entf` löschen, Pfeiltasten verschieben, `Esc` Auswahl aufheben oder Schrank verlassen.
