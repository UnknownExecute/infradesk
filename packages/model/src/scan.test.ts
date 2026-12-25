import { describe, expect, it } from 'vitest';
import { demoDoc } from './demo';
import { guessType, matchHosts, networkHosts, normMac, silentDevices, type FoundHost } from './scan';
import { deviceType } from './catalog';

const host = (ip: string, mac?: string): FoundHost => ({ key: mac ?? ip, ip, mac, ports: [], firstSeen: '', lastSeen: '', ignored: false, current: true });

describe('Netz', () => {
  it('zählt nur Adressen, die Geräte haben können', () => {
    const list = networkHosts('192.168.1.77/24') as string[];
    expect([list[0], list.at(-1), list.length]).toEqual(['192.168.1.1', '192.168.1.254', 254]);
    expect(networkHosts('10.0.0.5/32')).toEqual(['10.0.0.5']);
    expect((networkHosts('10.0.0.0/22') as string[]).length).toBe(1022);
  });
  it.each(['8.8.8.0/24', '10.0.0.0/8', '172.32.0.0/24', '192.168.1.0', 'x/24', '192.168.1.300/24', '192.168.1.0/33'])('lehnt %s ab', (net) => {
    expect(typeof networkHosts(net)).toBe('string');
  });
});

describe('Abgleich mit dem Plan', () => {
  const doc = demoDoc();
  const sw = doc.devices.find((d) => d.name === 'SW-01')!;
  sw.mac = 'AA-BB-CC-00-00-01';
  const state = (h: FoundHost) => matchHosts(doc, [h])[0]!;
  it('erkennt Geräte an der MAC-Adresse, auch mit neuer IP', () => {
    expect(state(host('10.0.1.11', 'aa:bb:cc:00:00:01')).state).toBe('known');
    expect(state(host('10.0.1.99', 'aa:bb:cc:00:00:01'))).toMatchObject({ state: 'moved', device: { name: 'SW-01' } });
  });
  it('meldet ein fremdes Gerät unter bekannter IP', () => {
    expect(state(host('10.0.1.11', 'aa:bb:cc:00:00:02')).state).toBe('conflict');
  });
  it('kennt VMs und findet Neues', () => {
    expect(state(host('10.0.1.12', 'aa:bb:cc:00:00:03')).state).toBe('no-mac');
    expect(state(host('10.0.40.31', 'aa:bb:cc:00:00:04'))).toMatchObject({ state: 'known', service: { name: 'VM Datenbank' } });
    expect(state(host('10.0.1.200')).state).toBe('new');
  });
  it('nennt Geräte, die nicht geantwortet haben', () => {
    const silent = silentDevices(doc, '10.0.1.0/24', [host('10.0.1.11', 'aa:bb:cc:00:00:01')]).map((d) => d.name);
    expect(silent).toContain('SW-02');
    expect(silent).not.toContain('SW-01');
    expect(silent).not.toContain('SRV-01');
  });
});

it('liest MAC-Adressen in jeder Schreibweise und rät nur vorhandene Typen', () => {
  expect(normMac('00-1A-2b-3c-4d-5e')).toBe('00:1a:2b:3c:4d:5e');
  expect(normMac('ff:ff:ff:ff:ff:ff')).toBeUndefined();
  for (const ports of [[9100], [8006], [445, 5000], [5060], [53, 80], [5432], [22], [445]]) expect(() => deviceType(guessType(ports))).not.toThrow();
});
