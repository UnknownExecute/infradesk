import { portId } from './graph';
import type { Cable, Device, Doc, Item, ItemKind, Opening, Person, Room, Service } from './types';

const day = (now: Date, offset: number) => {
  const d = new Date(now);
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, '0')}-${`${d.getDate()}`.padStart(2, '0')}`;
};

/** Beispielfirma; alle Namen sind erfunden. */
export function demoDoc(now = new Date()): Doc {
  const rooms: Room[] = [
    { id: 'r-buch', name: 'Buchhaltung', x: 0, y: 0, w: 500, h: 420, floor: 'carpet' },
    { id: 'r-vert', name: 'Vertrieb', x: 500, y: 0, w: 620, h: 420, floor: 'oak' },
    { id: 'r-bespr', name: 'Besprechung', x: 1120, y: 0, w: 400, h: 420, floor: 'carpet' },
    { id: 'r-gf', name: 'Geschäftsführung', x: 1520, y: 0, w: 380, h: 420, floor: 'oak' },
    { id: 'r-flur', name: 'Flur', x: 0, y: 420, w: 1900, h: 160, floor: 'concrete' },
    { id: 'r-empf', name: 'Empfang', x: 0, y: 580, w: 420, h: 440, floor: 'oak' },
    { id: 'r-tech', name: 'Technikraum', x: 420, y: 580, w: 340, h: 440, floor: 'concrete' },
    { id: 'r-entw', name: 'Entwicklung', x: 760, y: 580, w: 700, h: 440, floor: 'carpet' },
    { id: 'r-kue', name: 'Küche', x: 1460, y: 580, w: 440, h: 440, floor: 'tile' },
  ];

  let n = 0;
  const open = (
    kind: Opening['kind'],
    x: number,
    y: number,
    len: number,
    dir: Opening['dir'],
    flip: Opening['flip'] = 0,
  ): Opening => ({ id: `o-${++n}`, kind, x, y, len, dir, flip });
  const openings: Opening[] = [
    open('door', 200, 420, 90, 'h', 0),
    open('door', 640, 420, 90, 'h', 1),
    open('door', 1300, 420, 90, 'h', 0),
    open('door', 1760, 420, 90, 'h', 0),
    open('door', 330, 580, 90, 'h', 3),
    open('door', 700, 580, 90, 'h', 2),
    open('door', 840, 580, 90, 'h', 2),
    open('door', 1540, 580, 90, 'h', 2),
    open('door', 0, 500, 110, 'v', 0),
    ...[130, 370, 660, 940, 1320, 1710].map((x) => open('window', x, 0, 160, 'h')),
    ...[960, 1250].map((x) => open('window', x, 1020, 180, 'h')),
    open('window', 200, 1020, 180, 'h'),
    open('window', 1900, 200, 160, 'v'),
    open('window', 1900, 800, 180, 'v'),
  ];

  const people: Person[] = (
    [
      ['Anna Berger', 'Leitung Buchhaltung'],
      ['Jonas Huber', 'Buchhaltung'],
      ['Mira Novak', 'Lohnverrechnung'],
      ['Lukas Steiner', 'Leitung Vertrieb'],
      ['Sophie Wagner', 'Vertrieb Innendienst'],
      ['Emre Yilmaz', 'Vertrieb Außendienst'],
      ['Clara Fuchs', 'Marketing'],
      ['Petra Lang', 'Geschäftsführung'],
      ['Nina Moser', 'Empfang'],
      ['David Egger', 'Entwicklung'],
      ['Lea Brunner', 'Entwicklung'],
      ['Tom Reiter', 'Qualitätssicherung'],
      ['Ines Pichler', 'Design'],
    ] as const
  ).map(([name, role], i) => ({ id: `p-${i + 1}`, name, role, phone: `DW ${101 + i}` }));

  const items: Item[] = [];
  const add = (
    kind: ItemKind,
    name: string,
    x: number,
    y: number,
    w: number,
    h: number,
    rot: Item['rot'] = 0,
    extra: Partial<Item> = {},
  ) => {
    const item: Item = { id: `i-${items.length + 1}`, kind, name, x, y, w, h, rot, ...extra };
    items.push(item);
    return item;
  };

  // Schreibtisch mit zugehöriger Dose an der nächsten Wand
  const seats: [number, number, Item['rot'], number, number, Item['rot']][] = [
    [130, 80, 0, 60, 8, 0],
    [360, 80, 0, 290, 8, 0],
    [340, 290, 0, 492, 250, 90],
    [640, 80, 0, 570, 8, 0],
    [870, 80, 0, 800, 8, 0],
    [760, 290, 0, 508, 250, 270],
    [960, 290, 0, 1112, 290, 90],
    [1700, 90, 0, 1810, 8, 0],
    [200, 730, 0, 8, 700, 270],
    [900, 680, 0, 960, 588, 0],
    [1120, 680, 0, 1180, 588, 0],
    [950, 875, 0, 768, 850, 270],
    [1310, 875, 0, 1452, 850, 90],
  ];
  const desks = seats.map(([x, y, rot], i) =>
    add('desk', `Platz ${i + 1}`, x, y, 160, 80, rot, { personId: people[i]!.id }),
  );
  const outlets = seats.map(([, , , x, y, rot], i) =>
    add('outlet', `Dose ${`${i + 1}`.padStart(2, '0')}`, x, y, 18, 10, rot),
  );

  const table = add('table', 'Besprechungstisch', 1320, 220, 240, 110);
  add('table', 'Esstisch', 1640, 760, 140, 80);
  add('kitchen', 'Küchenzeile', 1720, 985, 340, 60, 180);
  add('sofa', 'Sofa', 1590, 260, 150, 70, 90);
  add('sofa', 'Wartebereich', 210, 965, 180, 70, 180);
  add('plant', 'Pflanze', 1865, 385, 50, 50);
  add('plant', 'Pflanze', 45, 625, 50, 50);
  add('plant', 'Pflanze', 1485, 385, 50, 50);
  add('plant', 'Pflanze', 1415, 975, 50, 50);
  add('cabinet', 'Aktenschrank', 28, 270, 120, 40, 90);
  add('cabinet', 'Regal', 1092, 130, 140, 40, 90);
  add('cabinet', 'Lagerregal', 735, 850, 200, 45, 90);
  const printer = add('printer', 'Drucker Flur', 1010, 465, 60, 60);
  const tv = add('tv', 'Display', 1500, 210, 130, 12, 90);
  const aps = [
    add('ap', 'WLAN West', 330, 500, 24, 24),
    add('ap', 'WLAN Mitte', 1060, 540, 24, 24),
    add('ap', 'WLAN Ost', 1640, 500, 24, 24),
  ];
  const netRack = add('rack', 'Netzwerkschrank', 510, 720, 80, 80, 0, {
    rack: { units: 18, purpose: 'network' },
  });
  const srvRack = add('rack', 'Serverschrank', 640, 730, 80, 100, 0, {
    rack: { units: 24, purpose: 'server' },
  });
  void table;

  const devices: Device[] = [];
  const dev = (typeId: string, name: string, itemId: string, extra: Partial<Device> = {}) => {
    const d: Device = { id: `d-${devices.length + 1}`, typeId, name, itemId, ...extra };
    devices.push(d);
    return d;
  };
  const inRack = (rack: Item) => (typeId: string, name: string, unit: number, extra = {}) =>
    dev(typeId, name, rack.id, { unit, ...extra });

  const net = inRack(netRack);
  const patchA = net('patch-24', 'Patchfeld A', 18);
  net('guide-1', 'Kabelführung', 17);
  const sw1 = net('tl-sg3428', 'SW-01', 16, { ip: '10.0.1.11', bought: '2024-03-12' });
  const patchB = net('patch-24', 'Patchfeld B', 14);
  net('guide-1', 'Kabelführung', 13);
  const sw3 = net('tl-sg2210mp', 'SW-03 PoE', 12, { ip: '10.0.1.13', bought: '2025-06-02' });
  const sw2 = net('tl-sg3428x', 'SW-02', 10, { ip: '10.0.1.12', bought: '2024-03-12' });
  const router = net('er7206', 'RT-01', 8, {
    ip: '10.0.1.1',
    note: 'Glasfaser-Modem des Providers steht links neben dem Schrank.',
  });
  const oc = net('oc300', 'Omada', 7, { ip: '10.0.1.5' });
  net('pdu-8', 'Strom A', 4);
  const ups1 = net('ups-2u', 'USV-01', 1, { ip: '10.0.1.21', bought: '2022-11-08' });

  const srv = inRack(srvRack);
  srv('blank-1', 'Blindplatte', 24);
  const nas = srv('nas-2u', 'NAS-01', 20, { ip: '10.0.40.20', bought: '2023-05-20' });
  const s1 = srv('server-2u', 'SRV-01', 15, {
    ip: '10.0.40.11',
    note: 'Virtualisierung, Produktivsystem',
    bought: '2023-05-20',
  });
  const s2 = srv('server-2u', 'SRV-02', 13, {
    ip: '10.0.40.12',
    note: 'Virtualisierung, zweiter Knoten',
    bought: '2023-05-20',
  });
  const s3 = srv('server-1u', 'BACKUP-01', 11, { ip: '10.0.40.13' });
  srv('pdu-8', 'Strom B', 4);
  const ups2 = srv('ups-2u', 'USV-02', 1, { ip: '10.0.1.22', bought: '2023-05-20' });

  const cables: Cable[] = [];
  const vlans: Record<string, number> = {};
  const GREY = '#8b9096';
  const wire = (
    a: string,
    b: string,
    color: string,
    type: Cable['type'] = 'Cat6a',
    length?: number,
  ) => cables.push({ id: `c-${cables.length + 1}`, a, b, color, type, length });
  const p = (d: Device, key: string | number) => portId(d.id, `${key}`);

  const boxes = outlets.map((o) => dev('outlet-2', o.name, o.id));
  let sw1Port = 1;
  let poePort = 1;
  desks.forEach((desk, i) => {
    const two = `${i + 1}`.padStart(2, '0');
    const laptop = [3, 5, 6, 7, 9, 10, 12].includes(i);
    const pc = dev(laptop ? 'laptop' : 'pc', `${laptop ? 'NB' : 'PC'}-${two}`, desk.id, {
      ip: `10.0.10.${20 + i}`,
    });
    const box = boxes[i]!;
    wire(p(pc, 'lan'), p(box, 1), '#2f7de1', 'Cat6a', 3);
    wire(p(box, 'r1'), p(patchA, `r${i + 1}`), GREY, 'Cat7', 18 + i * 2);
    wire(p(patchA, i + 1), p(sw1, sw1Port), '#2f7de1', 'Cat6a', 0.5);
    vlans[p(sw1, sw1Port++)] = 10;
    wire(p(box, 'r2'), p(patchB, `r${i + 1}`), GREY, 'Cat7', 18 + i * 2);
    if ([0, 3, 7, 8].includes(i)) {
      const phone = dev('phone', `TEL-${two}`, desk.id, { ip: `10.0.20.${20 + i}` });
      wire(p(phone, 'lan'), p(box, 2), '#f2b705', 'Cat6a', 3);
      wire(p(patchB, i + 1), p(sw3, poePort), '#f2b705', 'Cat6a', 0.5);
      vlans[p(sw3, poePort++)] = 20;
    }
  });
  const direct = (d: Device, slot: number, sw: Device, port: number, color: string, vlan: number) => {
    wire(p(d, 'lan'), p(patchB, `r${slot}`), GREY, 'Cat7', 22);
    wire(p(patchB, slot), p(sw, port), color, 'Cat6a', 0.5);
    vlans[p(sw, port)] = vlan;
  };
  aps.forEach((ap, i) =>
    direct(dev('eap670', `AP-0${i + 1}`, ap.id, { ip: `10.0.1.3${i + 1}` }), 19 + i, sw3, poePort++, '#1fa35c', 30),
  );
  direct(dev('printer', 'DR-01', printer.id, { ip: '10.0.10.200' }), 22, sw1, sw1Port++, '#2f7de1', 10);
  direct(dev('tv', 'TV-01', tv.id, { ip: '10.0.10.210' }), 23, sw1, sw1Port++, '#2f7de1', 10);

  wire(p(router, 1), p(sw1, 24), '#d8315b', 'Cat6a', 0.5);
  wire(p(oc, 1), p(sw1, 23), '#d8315b', 'Cat6a', 0.5);
  wire(p(sw1, 25), p(sw3, 9), '#d8315b', 'LWL', 0.5);
  wire(p(sw1, 26), p(sw2, 25), '#d8315b', 'LWL', 0.5);
  [s1, s2, s3, nas].forEach((d, i) => {
    wire(p(d, 'nic1'), p(sw2, 1 + i * 2), '#8e5bd0', 'Cat6a', 3);
    wire(p(d, 'nic2'), p(sw2, 2 + i * 2), '#8e5bd0', 'Cat6a', 3);
    vlans[p(sw2, 1 + i * 2)] = 40;
    vlans[p(sw2, 2 + i * 2)] = 40;
  });
  wire(p(ups1, 'nic1'), p(sw2, 21), GREY, 'Cat6a', 2);
  wire(p(ups2, 'nic1'), p(sw2, 22), GREY, 'Cat6a', 3);

  const services: Service[] = [];
  const run = (kind: Service['kind'], name: string, on: Device, extra: Partial<Service> = {}) => {
    const s: Service = { id: `s-${services.length + 1}`, kind, name, deviceId: on.id, ...extra };
    services.push(s);
    return s;
  };
  for (const [host, version] of [[s1, '9'], [s2, '8']] as const) run('system', 'Proxmox VE', host, { product: 'proxmox-ve', version, url: `https://${host.ip}:8006`, port: 8006, ip: host.ip });
  run('system', 'Debian', s3, { product: 'debian', version: '12', ip: s3.ip, port: 22 });
  const backup = 'Jede Nacht auf BACKUP-01, 30 Tage';
  const dbVm = run('vm', 'VM Datenbank', s1, { product: 'debian', version: '12', ip: '10.0.40.31', backup });
  const db = run('service', 'PostgreSQL', s1, { parentId: dbVm.id, product: 'postgresql', version: '13', ip: '10.0.40.31', port: 5432 });
  const files = run('service', 'Dateifreigaben', nas, { ip: nas.ip, port: 445, backup: 'Jede Nacht auf BACKUP-01, 90 Tage' });
  const appVm = run('vm', 'VM Anwendungen', s2, { product: 'ubuntu', version: '22.04', ip: '10.0.40.32', backup });
  run('container', 'Warenwirtschaft', s2, { parentId: appVm.id, ip: '10.0.40.32', port: 443, url: 'https://10.0.40.32', dependsOn: [db.id], ownerId: people[0]!.id });
  run('container', 'Nextcloud', s2, { parentId: appVm.id, product: 'nextcloud', version: '30', ip: '10.0.40.32', port: 8443, url: 'https://10.0.40.32:8443', dependsOn: [db.id, files.id], ownerId: people[9]!.id });
  run('service', 'Sicherung', s3, { dependsOn: [files.id], note: 'Prüft jeden Morgen, ob alle Sicherungen gelaufen sind.' });

  /* Zwei kleine Standorte mit eigener Firewall */
  const branch = (siteId: string, code: string, net: string, seats: number) => {
    rooms.push(
      { id: `r-${siteId}-1`, siteId, name: 'Büro', x: 0, y: 0, w: 560, h: 420, floor: 'oak' },
      { id: `r-${siteId}-2`, siteId, name: 'Technik', x: 560, y: 0, w: 220, h: 420, floor: 'concrete' },
    );
    openings.push(
      { ...open('door', 560, 330, 90, 'v', 1), siteId }, { ...open('door', 280, 420, 100, 'h'), siteId },
      { ...open('window', 140, 0, 160, 'h'), siteId }, { ...open('window', 400, 0, 160, 'h'), siteId },
    );
    const rack = add('rack', `Schrank ${code}`, 700, 80, 80, 80, 0, { siteId, rack: { units: 12, purpose: 'network' } });
    const fw = dev('firewall-1u', `FW-${code}`, rack.id, { unit: 11, ip: `${net}.1` });
    const sw = dev('switch-24', `SW-${code}`, rack.id, { unit: 9, ip: `${net}.2` });
    wire(p(fw, 1), p(sw, 24), '#d8315b', 'Cat6a', 0.5);
    for (let i = 0; i < seats; i++) {
      const desk = add('desk', `Platz ${code} ${i + 1}`, 130 + (i % 2) * 250, 85 + Math.floor(i / 2) * 190, 160, 80, 0, { siteId });
      const nb = dev('laptop', `NB-${code}-${i + 1}`, desk.id, { ip: `${net}.${20 + i}` });
      wire(p(nb, 'lan'), p(sw, i + 1), '#2f7de1', 'Cat6a', 12);
    }
    return fw;
  };
  const graz = branch('site-graz', 'GRZ', '10.1.0', 4);
  const salzburg = branch('site-sbg', 'SBG', '10.2.0', 3);
  const branches: Pick<Doc, 'sites' | 'tunnels' | 'uplinks'> = {
    sites: [
      { id: 'main', name: 'Zentrale Linz', address: 'Hauptplatz, 4020 Linz', lat: 48.3059, lon: 14.2865, networks: ['10.0.0.0/16'], x: 0, y: 0 },
      { id: 'site-graz', name: 'Filiale Graz', address: 'Hauptplatz, 8010 Graz', lat: 47.0709, lon: 15.4383, networks: ['10.1.0.0/16'], floor: 'Erdgeschoss', trunkY: 220, x: 520, y: 330 },
      { id: 'site-sbg', name: 'Lager Salzburg', address: 'Residenzplatz, 5020 Salzburg', lat: 47.7986, lon: 13.0472, networks: ['10.2.0.0/16'], floor: 'Erdgeschoss', trunkY: 220, x: -520, y: 330 },
    ],
    tunnels: [
      { id: 'tu-1', a: router.id, b: graz.id, type: 'ipsec', status: 'up' },
      { id: 'tu-2', a: router.id, b: salzburg.id, type: 'ipsec', status: 'up' },
      { id: 'tu-3', a: salzburg.id, b: graz.id, type: 'wireguard', status: 'down', note: 'Ausweichweg, falls die Zentrale ausfällt. Seit dem Tausch der Leitung in Graz gestört.' },
    ],
    uplinks: [
      { id: 'up-1', siteId: 'main', name: 'Glasfaser', deviceId: router.id, ip: '203.0.113.10', speed: '1000/300 Mbit/s', status: 'up' },
      { id: 'up-2', siteId: 'main', name: 'LTE Reserve', deviceId: router.id, speed: '100/50 Mbit/s', status: 'up' },
      { id: 'up-3', siteId: 'site-graz', name: 'Kabel Internet', deviceId: graz.id, ip: '198.51.100.20', speed: '250/50 Mbit/s', status: 'up' },
      { id: 'up-4', siteId: 'site-sbg', name: 'DSL', deviceId: salzburg.id, ip: '198.51.100.40', speed: '100/20 Mbit/s', status: 'up' },
    ],
  };

  const steps = (...texts: string[]) => texts.map((text) => ({ text, done: false }));
  return {
    version: 1,
    company: 'Muster GmbH',
    floor: 'Erdgeschoss',
    trunkY: 500,
    ...branches,
    rooms,
    openings,
    items,
    people,
    devices,
    cables,
    vlans,
    services,
    files: [],
    tasks: [
      {
        id: 't-1',
        title: 'Akkus der USV prüfen',
        targetId: ups1.id,
        due: day(now, -6),
        everyMonths: 12,
        steps: steps('Selbsttest starten', 'Laufzeit unter Last notieren', 'Akkus auf Wölbung prüfen', 'Lüfter reinigen'),
      },
      {
        id: 't-2',
        title: 'Firmware der Switches aktualisieren',
        targetId: netRack.id,
        due: day(now, 5),
        everyMonths: 6,
        steps: steps('Konfiguration sichern', 'SW-03 aktualisieren', 'SW-02 aktualisieren', 'SW-01 aktualisieren', 'Uplinks prüfen'),
      },
      {
        id: 't-3',
        title: 'Wiederherstellung aus der Sicherung testen',
        targetId: s3.id,
        due: day(now, 12),
        everyMonths: 3,
        steps: steps('Zufällige VM auswählen', 'In getrenntem Netz starten', 'Daten stichprobenartig prüfen'),
      },
      {
        id: 't-4',
        title: 'Drucker warten',
        targetId: devices.find((d) => d.name === 'DR-01')!.id,
        due: day(now, 34),
        everyMonths: 6,
        steps: steps('Einzugsrollen reinigen', 'Zählerstand notieren', 'Toner bestellen'),
      },
      {
        id: 't-5',
        title: 'Serverschrank reinigen und Kabel prüfen',
        targetId: srvRack.id,
        due: day(now, 61),
        everyMonths: 12,
        steps: steps('Staubfilter wechseln', 'Kabel auf Zug prüfen', 'Temperatur notieren'),
      },
    ],
    history: {
      [ups1.id]: [
        { id: 'h-1', date: day(now, -371), text: 'Akkus geprüft, Laufzeit 14 Minuten', by: 'IT' },
      ],
      [sw1.id]: [
        { id: 'h-2', date: day(now, -178), text: 'Firmware aktualisiert, Konfiguration gesichert', by: 'IT' },
        { id: 'h-3', date: day(now, -40), text: 'Port 9 neu belegt', by: 'IT' },
      ],
    },
  };
}

export const emptyDoc = (): Doc => ({
  version: 1,
  company: 'Neue Firma',
  floor: 'Erdgeschoss',
  trunkY: 300,
  sites: [],
  tunnels: [],
  uplinks: [],
  rooms: [],
  openings: [],
  items: [],
  people: [],
  devices: [],
  cables: [],
  services: [],
  files: [],
  tasks: [],
  history: {},
  vlans: {},
});
