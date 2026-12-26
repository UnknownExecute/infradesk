import { describe, expect, it } from 'vitest';
import { completeTask, remove } from './commands';
import { demoDoc } from './demo';
import { logMaintenance, runAll } from './operations';
import { CONTROLS, SECURITY_TEMPLATES, evidence, planSecurity, securityStatus } from './security';
import { COMPANY } from './types';
import { docProblems } from './validate';

const NOW = '2026-12-25';

describe('Sicherheitsaufgaben', () => {
  it('nennen nur bekannte Punkte der Norm', () => {
    for (const t of SECURITY_TEMPLATES) for (const c of t.controls) expect(CONTROLS[c], `${t.id} ${c}`).toBeTruthy();
  });
  it('werden einmal je Gerät eingeplant, nicht doppelt', () => {
    const doc = demoDoc();
    expect(planSecurity(doc, NOW).length).toBeGreaterThan(SECURITY_TEMPLATES.length);
    expect(doc.tasks.filter((t) => t.template === 'ups')).toHaveLength(2);
    expect(doc.tasks.filter((t) => t.template === 'access').map((t) => t.targetId)).toEqual([COMPANY]);
    expect(planSecurity(doc, NOW)).toEqual([]);
    expect(docProblems(doc)).toEqual([]);
  });
  it('zeigen fehlt, überfällig und erledigt', () => {
    const doc = demoDoc();
    const state = (id: string, on = NOW) => securityStatus(doc, on).find((s) => s.template.id === id)!;
    expect(state('access').state).toBe('missing');
    planSecurity(doc, NOW, ['access']);
    expect(state('access').state).toBe('ok');
    expect(state('access', '2027-06-01').state).toBe('overdue');
    completeTask(doc, state('access').tasks[0]!.id, 'Eva', 'passt', { date: '2027-06-01' });
    expect(state('access', '2027-06-01')).toMatchObject({ state: 'ok', last: { by: 'Eva', check: { result: 'ok' } } });
  });
});

describe('Nachweis', () => {
  it('hält Schritte und Ergebnis fest und macht aus Mängeln eine Aufgabe', () => {
    const doc = demoDoc();
    planSecurity(doc, NOW, ['restore']);
    const task = doc.tasks.find((t) => t.template === 'restore')!;
    task.steps[0]!.done = true;
    completeTask(doc, task.id, 'Eva', 'Datei kaputt', { date: NOW, result: 'issues' });
    const [entry] = doc.history[COMPANY]!;
    expect(entry!.check).toMatchObject({ result: 'issues', template: 'restore' });
    expect(entry!.check!.steps.map((s) => s.done)).toEqual([true, false, false, false]);
    expect(doc.tasks.find((t) => t.title.startsWith('Mangel beheben'))).toMatchObject({ due: '2027-01-08', everyMonths: 0 });
    expect(task).toMatchObject({ due: '2027-06-25' });
    expect(task.steps.every((s) => !s.done)).toBe(true);
  });
  it('bleibt, wenn das Gerät ausgemustert ist', () => {
    const doc = demoDoc();
    const ups = doc.devices.find((d) => d.name === 'USV-01')!;
    remove(doc, 'device', ups.id);
    expect(docProblems(doc)).toEqual([]);
    expect(evidence(doc, '2000-01-01', '2100-01-01').some((h) => h.target === 'USV-01')).toBe(true);
  });
  it('geht auch über die KI, mit offenen Schritten nur als Mangel', () => {
    const { doc } = runAll(demoDoc(), [{ op: 'plan_security', templates: ['entry'] }]);
    const entry = { task: 'Zutritt zum Technikraum prüfen', note: 'Tür klemmt' };
    expect(() => logMaintenance(doc, entry, 'x')).toThrow('Noch offen');
    expect(logMaintenance(doc, { ...entry, result: 'issues' }, 'x')).toContain('Folgeaufgabe');
  });
});
