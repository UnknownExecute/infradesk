import { describe, expect, it } from 'vitest';
import { addFoundTunnel, applyDocker, applyMachine, applyTunnel, deviceOf, goneServices, parseDocker, tunnelDiffers, tunnelOf, typeOf, type FoundMachine } from './connections';
import { demoDoc } from './demo';
import { docProblems } from './validate';

const doc = demoDoc();
const hosts = doc.devices.filter((d) => doc.services.some((s) => s.deviceId === d.id && s.product === 'proxmox-ve'));
const [s1, s2] = hosts as [(typeof hosts)[0], (typeof hosts)[0]];
const machine = (key: string, more: Partial<FoundMachine> = {}): FoundMachine => ({ key, category: 'server', name: key, services: [], online: true, ...more });

describe('Anbindungen', () => {
  it('erkennt Geräte an MAC-Adresse, IP-Adresse oder Namen', () => {
    expect(deviceOf(doc, machine('x', { ip: s1.ip }))?.id).toBe(s1.id);
    expect(deviceOf(doc, machine(`${s2.name.toLowerCase()}.firma.lan`))?.id).toBe(s2.id);
    expect(deviceOf(doc, machine('fremd'))).toBeUndefined();
  });

  it('übernimmt Version, neue VMs und Umzüge, löscht aber nichts', () => {
    const next = structuredClone(doc);
    const vm = { kind: 'vm', running: true } as const;
    const all = [
      machine('a', { ip: s1.ip, system: { name: 'Proxmox VE', product: 'proxmox-ve', version: '9.1.2' }, services: [{ ...vm, name: 'VM Anwendungen', product: 'ubuntu', version: '22.04' }, { ...vm, name: 'Neu', ip: '10.0.40.99' }] }),
      machine('b', { ip: s2.ip, system: { name: 'Proxmox VE', product: 'proxmox-ve', version: '8' } }),
    ];
    const lines = applyMachine(next, s1.id, all[0]!, all);
    expect(lines).toEqual(['Proxmox VE 9.1.2 statt Proxmox VE 9', `VM Anwendungen ist von ${s2.name} hierher umgezogen`, 'Neu neu']);
    expect(applyMachine(next, s1.id, all[0]!, all)).toEqual([]);
    const moved = next.services.find((s) => s.name === 'VM Anwendungen')!;
    expect(next.services.filter((s) => s.parentId === moved.id).every((s) => s.deviceId === s1.id)).toBe(true);
    expect(docProblems(next)).toEqual([]);
    expect(next.services.length).toBe(doc.services.length + 1);
    expect(goneServices(next, next.devices.find((d) => d.id === s1.id)!, all).map((s) => s.name)).toContain('VM Datenbank');
  });

  it('ersetzt eine genaue Version nicht durch eine ungenaue', () => {
    const next = structuredClone(doc);
    next.services.find((s) => s.deviceId === s1.id && s.kind === 'system')!.version = '9.1.2';
    expect(applyMachine(next, s1.id, machine('a', { system: { name: 'Proxmox VE', product: 'proxmox-ve', version: '9' } }))).toEqual([]);
  });

  it('schlägt den passenden Gerätetyp vor', () => {
    const type = (model: string) => typeOf(machine('x', { category: 'switch', model }));
    expect([type('SG3428X'), type('SG3428'), type('TL-SG2210MP'), type('SG3452'), type('SG2008'), type('Irgendwas')]).toEqual(['tl-sg3428x', 'tl-sg3428', 'tl-sg2210mp', 'switch-48', 'switch-8', 'switch-24']);
  });

  it('ordnet Tunnel über die Adresse der Gegenstelle zu', () => {
    const next = structuredClone(doc);
    const [tunnel] = next.tunnels;
    const router = next.devices.find((d) => d.id === tunnel!.a)!;
    const found = { machine: 'x', name: 'irgendein-name', type: 'ipsec', up: false, remote: '198.51.100.20' } as const;
    expect(tunnelOf(next, router, found)?.id).toBe(tunnel!.id);
    expect(tunnelDiffers(tunnel!, found)).toBe(true);
    applyTunnel(next, tunnel!.id, found);
    expect(tunnel!.status).toBe('down');
    // Ohne sichere Auskunft bleibt der Zustand, wie er ist
    expect(tunnelDiffers(tunnel!, { ...found, up: undefined })).toBe(false);
    // Nach Graz gibt es schon einen ohne Namen, nach dem Benennen kommt ein zweiter dazu
    const count = next.tunnels.length;
    expect(addFoundTunnel(next, router.id, 'site-graz', found)).toBeUndefined();
    expect([next.tunnels.length, tunnel!.name]).toEqual([count, 'irgendein-name']);
    expect(addFoundTunnel(next, router.id, 'site-graz', { ...found, name: 'zweiter' })).toBeUndefined();
    expect(next.tunnels.length).toBe(count + 1);
    expect(docProblems(next)).toEqual([]);
  });

  it('liest die Ausgabe von Docker', () => {
    const row = (o: object) => JSON.stringify(o);
    const text = [
      row({ Names: 'db', Image: 'postgres:18-alpine', Ports: '5432/tcp', State: 'running' }),
      row({ Names: 'cloud', Image: 'registry.firma.at:5000/x/nextcloud:31.0.2@sha256:abc', Ports: '0.0.0.0:8080->80/tcp, [::]:8080->80/tcp', Status: 'Up 2 days' }),
      row({ Names: 'eigenes', Image: 'eigenes:latest', State: 'exited' }),
    ].join('\r\n');
    const found = parseDocker(text);
    expect(found).toEqual([
      { kind: 'container', name: 'db', running: true, product: 'postgresql', version: '18' },
      { kind: 'container', name: 'cloud', running: true, product: 'nextcloud', version: '31.0.2', port: 8080 },
      { kind: 'container', name: 'eigenes', running: false },
    ]);
    expect(parseDocker('CONTAINER ID   IMAGE')).toContain('nicht die Ausgabe');
    expect(parseDocker('{"Names":"a')).toContain('abgeschnitten');
    const next = structuredClone(doc);
    const vm = next.services.find((s) => s.kind === 'vm')!;
    if (typeof found === 'string') throw new Error(found);
    expect(applyDocker(next, vm.deviceId, vm.id, found)).toHaveLength(3);
    expect(applyDocker(next, vm.deviceId, vm.id, found)).toEqual([]);
    expect(docProblems(next)).toEqual([]);
  });
});
