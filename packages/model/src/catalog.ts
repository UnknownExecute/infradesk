import type { Category, DeviceType, PortDef } from './types';

export const UNIT = 44.45;
export const RACK_W = 482.6;
/** Breite des Gehäuses zwischen den Rackohren */
export const EAR = 16;

const row = (
  count: number,
  x0: number,
  pitch: number,
  y: number,
  make: (i: number) => Omit<PortDef, 'x' | 'y'>,
): PortDef[] => Array.from({ length: count }, (_, i) => ({ ...make(i), x: x0 + i * pitch, y }));

/** Doppelreihe: ungerade Ports oben, gerade unten, in Blöcken zu 6 Spalten */
function doubleRow(count: number, x0: number, poe = false): PortDef[] {
  return Array.from({ length: count }, (_, i) => {
    const col = Math.floor(i / 2);
    return {
      key: `${i + 1}`,
      label: `${i + 1}`,
      kind: 'rj45' as const,
      side: 'front' as const,
      x: x0 + col * 14.2 + Math.floor(col / 6) * 5,
      y: i % 2 === 0 ? 15 : 30,
      poe,
    };
  });
}

const sfp = (count: number, from: number, x0: number, y = 30): PortDef[] =>
  row(count, x0, 17, y, (i) => ({
    key: `${from + i}`,
    label: `${from + i}`,
    kind: 'sfp',
    side: 'front',
  }));

function patchPanel(count: number): PortDef[] {
  const x0 = 38;
  const at = (i: number) => x0 + i * 17 + Math.floor(i / 6) * 5;
  return Array.from({ length: count }, (_, i) => i).flatMap((i) => [
    {
      key: `${i + 1}`,
      label: `${i + 1}`,
      kind: 'keystone' as const,
      side: 'front' as const,
      x: at(i),
      y: 25,
      through: `r${i + 1}`,
    },
    {
      key: `r${i + 1}`,
      label: `${i + 1} hinten`,
      kind: 'keystone' as const,
      side: 'rear' as const,
      x: RACK_W - at(i),
      y: 25,
      through: `${i + 1}`,
    },
  ]);
}

const rearNics = (count: number, y: number, mgmt = true): PortDef[] => [
  ...row(count, 200, 16, y, (i) => ({
    key: `nic${i + 1}`,
    label: `LAN ${i + 1}`,
    kind: 'rj45',
    side: 'rear',
  })),
  ...(mgmt
    ? row(1, 160, 0, y, () => ({ key: 'mgmt', label: 'Management', kind: 'rj45', side: 'rear' }))
    : []),
];

const single = (label = 'LAN'): PortDef[] => [
  { key: 'lan', label, kind: 'rj45', side: 'front', x: 0, y: 0 },
];

const outlet = (count: number): PortDef[] =>
  Array.from({ length: count }, (_, i) => i).flatMap((i) => [
    {
      key: `${i + 1}`,
      label: `${i + 1}`,
      kind: 'keystone' as const,
      side: 'front' as const,
      x: i * 20,
      y: 0,
      through: `r${i + 1}`,
    },
    {
      key: `r${i + 1}`,
      label: `${i + 1} Wand`,
      kind: 'keystone' as const,
      side: 'rear' as const,
      x: i * 20,
      y: 0,
      through: `${i + 1}`,
    },
  ]);

export const DEVICE_TYPES: DeviceType[] = [
  {
    id: 'tl-sg3428',
    vendor: 'TP-Link',
    model: 'TL-SG3428',
    category: 'switch',
    units: 1,
    hint: '24 × Gigabit, 4 × SFP',
    ports: [...doubleRow(24, 150), ...sfp(4, 25, 380)],
  },
  {
    id: 'tl-sg3428x',
    vendor: 'TP-Link',
    model: 'TL-SG3428X',
    category: 'switch',
    units: 1,
    hint: '24 × Gigabit, 4 × 10G SFP+',
    ports: [...doubleRow(24, 150), ...sfp(4, 25, 380)],
  },
  {
    id: 'tl-sg2210mp',
    vendor: 'TP-Link',
    model: 'TL-SG2210MP',
    category: 'switch',
    units: 1,
    hint: '8 × Gigabit PoE+, 2 × SFP',
    ports: [
      ...row(8, 210, 14.2, 28, (i) => ({
        key: `${i + 1}`,
        label: `${i + 1}`,
        kind: 'rj45',
        side: 'front',
        poe: true,
      })),
      ...sfp(2, 9, 345, 28),
    ],
  },
  {
    id: 'switch-8',
    vendor: 'Standard',
    model: 'Switch 8 Port',
    category: 'switch',
    units: 1,
    hint: '8 × Gigabit, anderer Hersteller',
    ports: doubleRow(8, 210),
  },
  {
    id: 'switch-24',
    vendor: 'Standard',
    model: 'Switch 24 Port',
    category: 'switch',
    units: 1,
    hint: '24 × Gigabit, 4 × SFP, anderer Hersteller',
    ports: [...doubleRow(24, 150), ...sfp(4, 25, 380)],
  },
  {
    id: 'switch-48',
    vendor: 'Standard',
    model: 'Switch 48 Port',
    category: 'switch',
    units: 1,
    hint: '48 × Gigabit, 2 × SFP, anderer Hersteller',
    ports: [...doubleRow(48, 56), ...sfp(2, 49, 430)],
  },
  {
    id: 'router',
    vendor: 'Standard',
    model: 'Router oder Firewall',
    category: 'router',
    units: 1,
    hint: 'WAN + 4 × Gigabit, anderer Hersteller',
    ports: [
      { key: 'wan', label: 'WAN', kind: 'rj45', side: 'front', x: 262, y: 28 },
      ...row(4, 290, 16, 28, (i) => ({ key: `${i + 1}`, label: `LAN ${i + 1}`, kind: 'rj45', side: 'front' })),
    ],
  },
  {
    id: 'er7206',
    vendor: 'TP-Link',
    model: 'ER7206',
    category: 'router',
    units: 1,
    hint: 'VPN-Router, SFP + 5 × Gigabit',
    ports: [
      { key: 'wan', label: 'WAN', kind: 'rj45', side: 'front', x: 262, y: 28 },
      ...sfp(1, 0, 236, 28).map((p) => ({ ...p, key: 'sfp', label: 'SFP WAN' })),
      ...row(4, 290, 16, 28, (i) => ({
        key: `${i + 1}`,
        label: `LAN ${i + 1}`,
        kind: 'rj45',
        side: 'front',
      })),
    ],
  },
  {
    id: 'firewall-1u',
    vendor: 'Standard',
    model: 'Firewall 1 HE',
    category: 'firewall',
    units: 1,
    hint: '2 × WAN, 6 × LAN, 2 × SFP',
    ports: [
      ...row(2, 200, 18, 28, (i) => ({ key: `wan${i + 1}`, label: `WAN ${i + 1}`, kind: 'rj45', side: 'front' })),
      ...row(6, 250, 16, 28, (i) => ({ key: `${i + 1}`, label: `LAN ${i + 1}`, kind: 'rj45', side: 'front' })),
      ...sfp(2, 7, 370, 28),
    ],
  },
  {
    id: 'oc300',
    vendor: 'TP-Link',
    model: 'Omada OC300',
    category: 'controller',
    units: 1,
    hint: 'Omada Controller',
    ports: row(2, 330, 18, 28, (i) => ({
      key: `${i + 1}`,
      label: `ETH ${i + 1}`,
      kind: 'rj45',
      side: 'front',
    })),
  },
  {
    id: 'patch-24',
    vendor: 'Standard',
    model: 'Patchfeld 24 Port Cat6a',
    category: 'patch',
    units: 1,
    hint: 'Leitet zur Wanddose durch',
    ports: patchPanel(24),
  },
  {
    id: 'guide-1',
    vendor: 'Standard',
    model: 'Kabelführung',
    category: 'cable-guide',
    units: 1,
    ports: [],
  },
  { id: 'blank-1', vendor: 'Standard', model: 'Blindplatte 1 HE', category: 'blank', units: 1, ports: [] },
  { id: 'pdu-8', vendor: 'Standard', model: 'Steckdosenleiste 8-fach', category: 'pdu', units: 1, ports: [] },
  {
    id: 'server-1u',
    vendor: 'Standard',
    model: 'Server 1 HE',
    category: 'server',
    units: 1,
    hint: '4 × SFF, 2 × LAN',
    ports: rearNics(2, 26),
  },
  {
    id: 'server-2u',
    vendor: 'Standard',
    model: 'Server 2 HE',
    category: 'server',
    units: 2,
    hint: '12 × LFF, 4 × LAN',
    ports: rearNics(4, 66),
  },
  {
    id: 'nas-2u',
    vendor: 'Standard',
    model: 'NAS 8 Schächte',
    category: 'nas',
    units: 2,
    hint: '8 Festplatten, 4 × LAN',
    ports: rearNics(4, 66, false),
  },
  {
    id: 'ups-2u',
    vendor: 'Standard',
    model: 'USV 1500 VA',
    category: 'ups',
    units: 2,
    hint: 'Mit Netzwerkkarte',
    ports: rearNics(1, 40, false),
  },
  {
    id: 'firewall-desk',
    vendor: 'Standard',
    model: 'Kleine Firewall',
    category: 'firewall',
    units: 0,
    ports: [
      { key: 'wan', label: 'WAN', kind: 'rj45', side: 'front', x: 0, y: 0 },
      ...row(4, 20, 16, 0, (i) => ({ key: `${i + 1}`, label: `LAN ${i + 1}`, kind: 'rj45', side: 'front' })),
    ],
  },
  {
    id: 'router-desk',
    vendor: 'Standard',
    model: 'Router mit WLAN',
    category: 'router',
    units: 0,
    ports: [
      { key: 'wan', label: 'WAN', kind: 'rj45', side: 'front', x: 0, y: 0 },
      ...row(4, 20, 16, 0, (i) => ({ key: `${i + 1}`, label: `LAN ${i + 1}`, kind: 'rj45', side: 'front' })),
    ],
  },
  { id: 'pc', vendor: 'Standard', model: 'PC', category: 'pc', units: 0, ports: single() },
  { id: 'laptop', vendor: 'Standard', model: 'Notebook mit Dock', category: 'laptop', units: 0, ports: single() },
  { id: 'phone', vendor: 'Standard', model: 'IP-Telefon', category: 'phone', units: 0, ports: single() },
  { id: 'printer', vendor: 'Standard', model: 'Multifunktionsdrucker', category: 'printer', units: 0, ports: single() },
  { id: 'eap670', vendor: 'TP-Link', model: 'EAP670', category: 'ap', units: 0, ports: single('PoE') },
  { id: 'tv', vendor: 'Standard', model: 'Display', category: 'tv', units: 0, ports: single() },
  { id: 'outlet-2', vendor: 'Standard', model: 'Netzwerkdose 2-fach', category: 'outlet', units: 0, ports: outlet(2) },
];

const byId = new Map(DEVICE_TYPES.map((t) => [t.id, t]));

export function deviceType(id: string): DeviceType {
  const t = byId.get(id);
  if (!t) throw new Error(`Unbekannter Gerätetyp: ${id}`);
  return t;
}

export const CATEGORY_LABEL: Record<Category, string> = {
  switch: 'Switch',
  router: 'Router',
  firewall: 'Firewall',
  controller: 'Controller',
  patch: 'Patchfeld',
  server: 'Server',
  nas: 'Speicher',
  ups: 'USV',
  pdu: 'Strom',
  blank: 'Zubehör',
  'cable-guide': 'Zubehör',
  pc: 'PC',
  laptop: 'Notebook',
  phone: 'Telefon',
  printer: 'Drucker',
  ap: 'Access Point',
  outlet: 'Netzwerkdose',
  tv: 'Display',
};

export const CABLE_COLORS = [
  { id: '#2f7de1', name: 'Blau' },
  { id: '#f2b705', name: 'Gelb' },
  { id: '#1fa35c', name: 'Grün' },
  { id: '#d8315b', name: 'Rot' },
  { id: '#8e5bd0', name: 'Violett' },
  { id: '#8b9096', name: 'Grau' },
];

export const VLANS: { id: number; name: string; color: string }[] = [
  { id: 1, name: 'Verwaltung', color: '#8b9096' },
  { id: 10, name: 'Büro', color: '#2f7de1' },
  { id: 20, name: 'Telefonie', color: '#f2b705' },
  { id: 30, name: 'WLAN', color: '#1fa35c' },
  { id: 40, name: 'Server', color: '#8e5bd0' },
];
