import { deviceType } from './catalog';
import { addMonths, uid } from './commands';
import { COMPANY, type Category, type Doc, type HistoryEntry, type Task } from './types';

/**
 * Wiederkehrende Sicherheitsaufgaben. Die Nummern verweisen auf Anhang A der ISO/IEC 27001:2022,
 * die Texte sind eigene Formulierungen und ersetzen die Norm nicht.
 */
export const CONTROLS: Record<string, string> = {
  '5.9': 'Bestand an Geräten und Daten',
  '5.11': 'Rückgabe beim Austritt',
  '5.18': 'Zugriffsrechte',
  '5.30': 'IT im Notfall',
  '7.2': 'Zutritt',
  '7.11': 'Stromversorgung',
  '7.12': 'Verkabelung',
  '7.13': 'Wartung der Geräte',
  '7.14': 'Sichere Entsorgung',
  '8.2': 'Administratorrechte',
  '8.7': 'Schutz vor Schadsoftware',
  '8.8': 'Schwachstellen und Updates',
  '8.9': 'Konfiguration',
  '8.13': 'Datensicherung',
  '8.15': 'Protokollierung',
  '8.17': 'Uhrzeit',
  '8.20': 'Netzwerksicherheit',
  '8.22': 'Trennung der Netze',
  '8.32': 'Änderungen',
};

export interface SecurityTemplate {
  id: string;
  title: string;
  controls: string[];
  /** 0: nur bei Bedarf, wird nicht automatisch geplant */
  everyMonths: number;
  /** Je Gerät dieser Art eine Aufgabe, sonst eine für die ganze Firma */
  per?: Category[];
  steps: string[];
}

export const SECURITY_TEMPLATES: SecurityTemplate[] = [
  { id: 'updates', title: 'Sicherheitsupdates einspielen', controls: ['8.8'], everyMonths: 1, per: ['server', 'nas'], steps: ['Aktuelle Sicherung vorhanden', 'Updates für System und Dienste einspielen', 'Neu starten, falls nötig', 'Dienste kontrollieren', 'Prüfen, ob es für alle Versionen noch Sicherheitsupdates gibt'] },
  { id: 'firmware', title: 'Firmware und Konfiguration der Netzwerkgeräte prüfen', controls: ['8.8', '8.9'], everyMonths: 3, steps: ['Konfiguration sichern', 'Firmware von Router, Switches und Access Points aktualisieren', 'Standardpasswörter ausschließen', 'Nicht benötigte Dienste und Ports abschalten'] },
  { id: 'backup-check', title: 'Datensicherung kontrollieren', controls: ['8.13'], everyMonths: 1, steps: ['Alle Sicherungen der letzten Wochen sind gelaufen', 'Neue Server und Dienste werden mitgesichert', 'Eine Kopie liegt außer Haus oder getrennt vom Netz'] },
  { id: 'restore', title: 'Wiederherstellung testen', controls: ['8.13', '5.30'], everyMonths: 6, steps: ['Stichprobe auswählen', 'In getrennter Umgebung wiederherstellen', 'Daten prüfen', 'Dauer notieren'] },
  { id: 'access', title: 'Zugriffsrechte prüfen', controls: ['5.18', '8.2'], everyMonths: 6, steps: ['Liste aller Konten ziehen', 'Konten ehemaliger Personen sind gesperrt', 'Administratorrechte nur für die, die sie brauchen', 'Freigaben und Gruppen mit den Verantwortlichen abstimmen'] },
  { id: 'leavers', title: 'Austritte prüfen', controls: ['5.11', '5.18'], everyMonths: 3, steps: ['Austritte seit der letzten Prüfung ermitteln', 'Geräte, Schlüssel und Karten sind zurück', 'Zugänge sind gesperrt', 'Plan ist angepasst'] },
  { id: 'malware', title: 'Schutz vor Schadsoftware prüfen', controls: ['8.7'], everyMonths: 3, steps: ['Schutz ist auf allen Rechnern und Servern aktiv', 'Aktualisierungen kommen an', 'Meldungen seit der letzten Prüfung ansehen'] },
  { id: 'firewall', title: 'Firewall und Fernzugänge prüfen', controls: ['8.20'], everyMonths: 6, per: ['router', 'firewall'], steps: ['Regeln durchgehen, nicht mehr benötigte entfernen', 'Von außen offene Ports prüfen', 'VPN-Zugänge mit der Personenliste abgleichen'] },
  { id: 'segments', title: 'Trennung der Netze prüfen', controls: ['8.22'], everyMonths: 12, steps: ['VLANs mit dem Plan abgleichen', 'Gäste-WLAN hat keinen Zugang zum Firmennetz', 'Verwaltung der Netzwerkgeräte ist nur aus dem Verwaltungsnetz erreichbar'] },
  { id: 'logs', title: 'Protokolle und Uhrzeit prüfen', controls: ['8.15', '8.17'], everyMonths: 3, steps: ['Protokolle werden aufgezeichnet und aufbewahrt', 'Auffällige Anmeldungen ansehen', 'Uhrzeit ist auf allen Servern gleich'] },
  { id: 'changes', title: 'Änderungen durchsehen', controls: ['8.32'], everyMonths: 3, steps: ['Protokoll der Änderungen durchgehen', 'Ungeplante Änderungen klären', 'Dokumentation ist auf aktuellem Stand'] },
  { id: 'inventory', title: 'Bestand mit dem Plan abgleichen', controls: ['5.9'], everyMonths: 12, steps: ['Räume und Schränke begehen', 'Fehlende oder neue Geräte nachtragen', 'Zu jedem Dienst ist eine verantwortliche Person eingetragen'] },
  { id: 'entry', title: 'Zutritt zum Technikraum prüfen', controls: ['7.2'], everyMonths: 12, steps: ['Liste der Schlüssel und Karten prüfen', 'Raum und Schränke sind versperrt', 'Türen und Fenster ansehen'] },
  { id: 'ups', title: 'USV testen', controls: ['7.11'], everyMonths: 12, per: ['ups'], steps: ['Selbsttest starten', 'Laufzeit unter Last notieren', 'Akkus ansehen', 'Server fahren rechtzeitig herunter'] },
  { id: 'cabling', title: 'Verkabelung kontrollieren', controls: ['7.12'], everyMonths: 12, steps: ['Patchungen stichprobenartig mit dem Plan abgleichen', 'Kabel auf Zug und Schäden prüfen', 'Ungenutzte Dosen sind nicht gepatcht'] },
  { id: 'hardware', title: 'Server und Speicher warten', controls: ['7.13'], everyMonths: 12, per: ['server', 'nas'], steps: ['Festplatten und Netzteile ohne Fehler', 'Lüfter und Filter reinigen', 'Garantie und Alter notieren'] },
  { id: 'emergency', title: 'Notfallplan üben', controls: ['5.30'], everyMonths: 12, steps: ['Ausfall eines wichtigen Geräts durchspielen', 'Telefonnummern und Zuständigkeiten stimmen', 'Notfallplan ist auch ohne IT lesbar', 'Erkenntnisse festhalten'] },
  { id: 'disposal', title: 'Gerät sicher ausmustern', controls: ['7.14', '5.9'], everyMonths: 0, steps: ['Benötigte Daten übernommen', 'Datenträger gelöscht oder zerstört', 'Zugänge und Zertifikate entfernt', 'Verbleib notiert'] },
];

export const securityTemplate = (id?: string) => SECURITY_TEMPLATES.find((t) => t.id === id);

const targets = (doc: Doc, t: SecurityTemplate) =>
  t.per ? doc.devices.filter((d) => t.per!.includes(deviceType(d.typeId).category)).map((d) => d.id) : [COMPANY];

const missing = (doc: Doc, t: SecurityTemplate) => targets(doc, t).filter((id) => !doc.tasks.some((x) => x.template === t.id && x.targetId === id));

export const fromTemplate = (t: SecurityTemplate): Pick<Task, 'title' | 'template' | 'everyMonths' | 'steps'> => ({
  title: t.title, template: t.id, everyMonths: t.everyMonths, steps: t.steps.map((text) => ({ text, done: false })),
});

const plusDays = (date: string, days: number) => new Date(Date.parse(date) + days * 864e5).toISOString().slice(0, 10);

/** Plant fehlende Aufgaben ein. Die ersten Termine verteilen sich, damit nicht alles auf einmal ansteht. */
export function planSecurity(doc: Doc, today: string, only?: string[]): Task[] {
  const list = SECURITY_TEMPLATES.filter((t) => (only ? only.includes(t.id) : t.everyMonths > 0));
  const added: Task[] = [];
  list.forEach((t, i) => {
    const due = plusDays(today, 7 + (only ? 0 : i * 4));
    for (const targetId of missing(doc, t)) added.push({ id: uid('t'), targetId, due, ...fromTemplate(t) });
  });
  doc.tasks.push(...added);
  return added;
}

export interface SecurityStatus {
  template: SecurityTemplate;
  /** none: es gibt kein passendes Gerät */
  state: 'missing' | 'overdue' | 'ok' | 'none';
  tasks: Task[];
  missing: number;
  last?: HistoryEntry;
}

export function securityStatus(doc: Doc, today: string): SecurityStatus[] {
  const checks = Object.values(doc.history).flat().filter((h) => h.check).sort((a, b) => b.date.localeCompare(a.date));
  return SECURITY_TEMPLATES.filter((t) => t.everyMonths > 0).map((template) => {
    const tasks = doc.tasks.filter((x) => x.template === template.id).sort((a, b) => a.due.localeCompare(b.due));
    const open = missing(doc, template).length;
    const none = !targets(doc, template).length;
    return {
      template, tasks, missing: open,
      state: none ? 'none' : open ? 'missing' : tasks.some((t) => t.due < today) ? 'overdue' : 'ok',
      last: checks.find((h) => h.check!.template === template.id),
    };
  });
}

/** Alle Einträge im Zeitraum, neueste zuerst, für den Nachweis */
export const evidence = (doc: Doc, from: string, to: string) =>
  Object.entries(doc.history)
    .flatMap(([targetId, list]) => list.map((h) => ({ ...h, targetId })))
    .filter((h) => h.date >= from && h.date <= to)
    .sort((a, b) => b.date.localeCompare(a.date));

export const defaultPeriod = (today: string) => ({ from: addMonths(today, -12), to: today });
