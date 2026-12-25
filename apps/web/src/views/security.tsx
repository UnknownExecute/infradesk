import { CalendarPlus, Download, Printer } from 'lucide-react';
import { useState } from 'react';
import {
  CONTROLS, SECURITY_TEMPLATES, defaultPeriod, evidence, planSecurity, securityStatus, securityTemplate, today, type Check, type HistoryEntry, type SecurityStatus,
} from '@infradesk/model';
import { useStore } from '../model/store';
import { targetName } from '../panels/dialogs';
import { Button, Field, dueText, formatDate } from '../ui/kit';
import { csvCell, download, Table, TD, TR } from './tables';

const Points = ({ controls }: { controls: string[] }) => (
  <>
    {controls.map((c) => (
      <span key={c} className="mr-3 whitespace-nowrap">
        <b className="font-medium">A {c}</b> <span className="text-soft">{CONTROLS[c]}</span>
      </span>
    ))}
  </>
);

const STATE: Record<SecurityStatus['state'], { label: string; tone: string }> = {
  ok: { label: 'im Plan', tone: 'text-[#0f7a42] dark:text-[#4fd18b]' },
  overdue: { label: 'überfällig', tone: 'text-bad' },
  missing: { label: 'nicht eingeplant', tone: 'text-warn' },
  none: { label: 'kein passendes Gerät', tone: 'text-soft' },
};

/** Welche Sicherheitsaufgaben laufen und welche fehlen */
export function SecurityTab() {
  const doc = useStore((s) => s.doc);
  const { update, say } = useStore.getState();
  const list = securityStatus(doc, today());
  const relevant = list.filter((s) => s.state !== 'none');
  const missing = list.filter((s) => s.state === 'missing');
  const plan = (only?: string[]) => {
    let n = 0;
    update((d) => void (n = planSecurity(d, today(), only).length));
    if (!useStore.getState().preview) say(n === 1 ? 'Eine Aufgabe eingeplant.' : `${n} Aufgaben eingeplant.`);
  };
  return (
    <>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-sunk px-4 py-3">
        <p>
          <b>
            {relevant.filter((s) => s.state === 'ok').length} von {relevant.length} Aufgaben
          </b>{' '}
          sind eingeplant und nicht überfällig.
        </p>
        {missing.length > 0 && (
          <Button variant="solid" icon={<CalendarPlus size={16} />} onClick={() => plan()}>
            Alle fehlenden einplanen
          </Button>
        )}
      </div>
      <Table head={['Aufgabe', 'Punkt in Anhang A', 'Wie oft', 'Zuletzt', 'Stand', '']}>
        {list.map(({ template: t, state, tasks, last }) => (
          <tr key={t.id} className={TR}>
            <td className={`${TD} font-medium`}>
              {tasks[0] ? (
                <button type="button" className="text-left underline-offset-4 hover:underline" onClick={() => useStore.setState({ taskId: tasks[0]!.id })}>
                  {t.title}
                </button>
              ) : (
                t.title
              )}
            </td>
            <td className={TD}>
              <Points controls={t.controls} />
            </td>
            <td className={`${TD} whitespace-nowrap`}>{t.everyMonths === 1 ? 'monatlich' : t.everyMonths === 12 ? 'jährlich' : `alle ${t.everyMonths} Monate`}</td>
            <td className={`${TD} whitespace-nowrap tabular-nums`}>
              {last ? formatDate(last.date) : <span className="text-soft">noch nie</span>}
              {last?.check?.result === 'issues' && <div className="text-warn">mit Mängeln</div>}
            </td>
            <td className={TD}>
              <span className={`font-medium ${STATE[state].tone}`}>{STATE[state].label}</span>
              {tasks[0] && <div className="text-soft">{dueText(tasks[0].due)}</div>}
            </td>
            <td className={`${TD} text-right`}>
              {state === 'missing' && (
                <Button onClick={() => plan([t.id])} aria-label={`${t.title} einplanen`}>
                  Einplanen
                </Button>
              )}
            </td>
          </tr>
        ))}
      </Table>
      <p className="mt-5 max-w-3xl text-sm text-soft">
        Die Aufgaben sind an ISO/IEC 27001:2022 angelehnt und auch ohne Zertifikat sinnvoll. Sie decken den technischen Teil ab. Risikobewertung, Richtlinien, Schulungen und interne Audits führst du weiterhin außerhalb von InfraDesk.
      </p>
    </>
  );
}

const RESULT: Record<Check['result'], string> = { ok: 'In Ordnung', issues: 'Mängel gefunden' };
const noteOf = (h: HistoryEntry) => (h.check ? h.text.slice(h.check.title.length).replace(/^: /, '') : h.text);
const stepsOf = (h: HistoryEntry) => (h.check?.steps.length ? `${h.check.steps.filter((s) => s.done).length} von ${h.check.steps.length} Schritten` : '');

/** Was im Zeitraum gemacht wurde, zum Drucken oder als PDF fürs Audit */
export function EvidenceTab() {
  const doc = useStore((s) => s.doc);
  const userName = useStore((s) => s.userName);
  const [period, setPeriod] = useState(() => defaultPeriod(today()));
  const [only, setOnly] = useState(true);
  const rows = evidence(doc, period.from, period.to).filter((h) => !only || h.check);
  const where = (h: (typeof rows)[number]) => h.target ?? targetName(doc, h.targetId);
  const csv = () =>
    download(
      `nachweise-${period.from}-bis-${period.to}.csv`,
      `\uFEFF${[['Datum', 'Fällig war', 'Aufgabe', 'Objekt', 'Anhang A', 'Ergebnis', 'Notiz', 'Schritte', 'Person'], ...rows.map((h) => [h.date, h.check?.due ?? '', h.check?.title ?? '', where(h), (securityTemplate(h.check?.template)?.controls ?? []).join(', '), h.check ? RESULT[h.check.result] : '', noteOf(h), stepsOf(h), h.by])].map((r) => r.map(csvCell).join(';')).join('\r\n')}`,
      'text/csv',
    );
  return (
    <>
      <div className="mb-5 flex flex-wrap items-end gap-3 print:hidden">
        <Field label="Von">
          <input type="date" className="field" value={period.from} onChange={(e) => e.target.value && setPeriod({ ...period, from: e.target.value })} />
        </Field>
        <Field label="Bis">
          <input type="date" className="field" value={period.to} onChange={(e) => e.target.value && setPeriod({ ...period, to: e.target.value })} />
        </Field>
        <label className="flex min-h-10 flex-1 items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-ink" checked={only} onChange={(e) => setOnly(e.target.checked)} />
          Nur abgeschlossene Wartungen
        </label>
        <Button icon={<Download size={16} />} onClick={csv}>
          CSV
        </Button>
        <Button icon={<Printer size={16} />} onClick={() => window.print()}>
          Drucken oder PDF
        </Button>
      </div>
      <p className="mb-4 hidden text-sm print:block">
        {doc.company}, {formatDate(period.from)} bis {formatDate(period.to)}, erstellt am {formatDate(today())} von {userName}
      </p>
      <Table head={['Datum', 'Aufgabe', 'Objekt', 'Ergebnis', 'Person']}>
        {rows.map((h) => {
          const controls = securityTemplate(h.check?.template)?.controls;
          const open = h.check?.steps.filter((s) => !s.done) ?? [];
          return (
            <tr key={h.id} className={`${TR} break-inside-avoid`}>
              <td className={`${TD} whitespace-nowrap tabular-nums`}>
                {formatDate(h.date)}
                {h.check && h.check.due < h.date && <div className="text-soft">fällig {formatDate(h.check.due)}</div>}
              </td>
              <td className={TD}>
                <div className="font-medium">{h.check?.title ?? noteOf(h)}</div>
                {h.check && <div className="whitespace-pre-line">{noteOf(h)}</div>}
                {controls && <div className="text-soft">Anhang A {controls.join(', ')}</div>}
              </td>
              <td className={TD}>{where(h)}</td>
              <td className={TD}>
                {h.check && <span className={h.check.result === 'issues' ? 'font-medium text-bad' : ''}>{RESULT[h.check.result]}</span>}
                <div className="text-soft">{stepsOf(h)}</div>
                {open.length > 0 && <div className="text-soft">Offen: {open.map((s) => s.text).join(', ')}</div>}
              </td>
              <td className={TD}>{h.by}</td>
            </tr>
          );
        })}
      </Table>
      {!rows.length && <p className="py-10 text-center text-soft">In diesem Zeitraum ist nichts eingetragen.</p>}
    </>
  );
}

export const TEMPLATE_OPTIONS = SECURITY_TEMPLATES.map((t) => ({ id: t.id, title: t.title }));
