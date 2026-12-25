/** Alle Maße im Raumplan in Zentimetern, im Schrank in Millimetern. */

export type FloorKind = 'oak' | 'carpet' | 'tile' | 'concrete';

export interface Room {
  id: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  floor: FloorKind;
}

export interface Opening {
  id: string;
  kind: 'door' | 'window';
  /** Mittelpunkt auf der Wand */
  x: number;
  y: number;
  len: number;
  dir: 'h' | 'v';
  /** Anschlag und Öffnungsrichtung der Tür */
  flip: 0 | 1 | 2 | 3;
}

export type ItemKind =
  | 'desk'
  | 'outlet'
  | 'ap'
  | 'printer'
  | 'rack'
  | 'table'
  | 'sofa'
  | 'plant'
  | 'cabinet'
  | 'kitchen'
  | 'tv';

export interface Item {
  id: string;
  kind: ItemKind;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rot: 0 | 90 | 180 | 270;
  personId?: string;
  /** Nur für Schränke */
  rack?: { units: number; purpose: 'network' | 'server' };
}

export interface Person {
  id: string;
  name: string;
  role: string;
  email?: string;
  phone?: string;
}

export type Category =
  | 'switch'
  | 'router'
  | 'controller'
  | 'patch'
  | 'server'
  | 'nas'
  | 'ups'
  | 'pdu'
  | 'blank'
  | 'cable-guide'
  | 'pc'
  | 'laptop'
  | 'phone'
  | 'printer'
  | 'ap'
  | 'outlet'
  | 'tv';

export type PortKind = 'rj45' | 'sfp' | 'keystone';

export interface PortDef {
  key: string;
  label: string;
  kind: PortKind;
  side: 'front' | 'rear';
  /** Mitte des Ports in mm ab linker oberer Ecke des Geräts, von der jeweiligen Seite gesehen */
  x: number;
  y: number;
  poe?: boolean;
  /** Gegenstück bei durchleitenden Geräten (Patchfeld, Dose) */
  through?: string;
}

export interface DeviceType {
  id: string;
  vendor: string;
  model: string;
  category: Category;
  /** 0 = nicht für den Schrank */
  units: number;
  ports: PortDef[];
  hint?: string;
}

export interface HistoryEntry {
  id: string;
  date: string;
  text: string;
  by: string;
}

export interface Device {
  id: string;
  typeId: string;
  name: string;
  /** Schrank oder Möbelstück, in/an dem das Gerät steht */
  itemId: string;
  /** Unterste belegte Höheneinheit, nur im Schrank */
  unit?: number;
  ip?: string;
  serial?: string;
  note?: string;
  bought?: string;
}

export interface Cable {
  id: string;
  a: string;
  b: string;
  color: string;
  type: 'Cat6a' | 'Cat7' | 'LWL' | 'DAC';
  length?: number;
  label?: string;
}

export interface Task {
  id: string;
  title: string;
  /** Gerät, Schrank, Möbelstück oder Dienst */
  targetId: string;
  due: string;
  everyMonths: number;
  steps: { text: string; done: boolean }[];
}

export type ServiceKind = 'system' | 'vm' | 'container' | 'service';

/** Software auf einem Gerät */
export interface Service {
  id: string;
  kind: ServiceKind;
  name: string;
  deviceId: string;
  /** VM oder Container, in dem der Dienst läuft */
  parentId?: string;
  /** Kennung des Produkts für die Prüfung, ob es noch Sicherheitsupdates gibt */
  product?: string;
  version?: string;
  ip?: string;
  port?: number;
  url?: string;
  /** Verantwortliche Person */
  ownerId?: string;
  /** Wie und wohin gesichert wird */
  backup?: string;
  /** Dienste, ohne die dieser nicht geht */
  dependsOn?: string[];
  note?: string;
}

export interface Doc {
  version: 1;
  company: string;
  floor: string;
  /** Waagrechte Hauptkabeltrasse im Plan */
  trunkY: number;
  rooms: Room[];
  openings: Opening[];
  items: Item[];
  people: Person[];
  devices: Device[];
  cables: Cable[];
  services: Service[];
  tasks: Task[];
  history: Record<string, HistoryEntry[]>;
  /** VLAN je Switchport */
  vlans: Record<string, number>;
}
