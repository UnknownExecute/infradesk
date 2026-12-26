import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, BellOff, BellRing } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Alert, AlertLevel, AlertTarget } from '@infradesk/model';
import { api } from '../api';
import { showDevice, useStore } from '../model/store';
import { useSync } from '../model/sync';
import { Button, Dialog } from '../ui/kit';
import { Problem } from './tenants';

const REFRESH = 60_000;
/** Nach einer Änderung am Plan kurz warten, bis sie gespeichert ist */
const AFTER_CHANGE = 2_000;

const when = new Intl.DateTimeFormat('de-AT', { dateStyle: 'short', timeStyle: 'short' });
const LEVEL: Record<AlertLevel, { title: string; dot: string }> = {
  bad: { title: 'Ausgefallen', dot: 'bg-bad' },
  warn: { title: 'Bald kümmern', dot: 'bg-warn' },
  info: { title: 'Steht an', dot: 'bg-soft' },
};
const LEVELS = Object.keys(LEVEL) as AlertLevel[];

const alertsKey = (tenantId?: string) => ['alerts', tenantId];
const useAlerts = () => {
  const tenantId = useSync((s) => s.tenantId);
  return useQuery({ queryKey: alertsKey(tenantId), enabled: !!tenantId, refetchInterval: REFRESH, queryFn: () => api<{ alerts: Alert[] }>('GET', `/tenants/${tenantId}/alerts`) });
};

function show(target: AlertTarget) {
  const { set } = useStore.getState();
  switch (target.type) {
    case 'device':
      return showDevice(target.id);
    case 'service':
      return set({ view: 'services', serviceId: target.id, selection: undefined });
    case 'task':
      return set({ view: 'maintenance', taskId: target.id, selection: undefined });
    case 'tunnel':
      return set({ view: 'sites', selection: { type: 'tunnel', id: target.id } });
    case 'connections':
      return set({ view: 'devices', devicesTab: 'connections', selection: undefined });
  }
}

function Row({ alert: a, onClose }: { alert: Alert; onClose: () => void }) {
  const tenantId = useSync((s) => s.tenantId);
  const readOnly = useStore((s) => s.readOnly);
  const client = useQueryClient();
  const mute = useMutation({ mutationFn: () => api('POST', `/tenants/${tenantId}/alerts/mute`, { key: a.key, muted: !a.mutedBy }), onSettled: () => client.invalidateQueries({ queryKey: alertsKey(tenantId) }) });
  return (
    <li className="flex items-start gap-3 border-t border-line py-3 text-sm">
      <span className={`mt-1.5 size-2.5 shrink-0 rounded-full ${a.resolvedAt ? 'bg-[#16a35a]' : LEVEL[a.level].dot}`} />
      <div className="min-w-0 flex-1">
        <div className="font-medium break-words">{a.title}</div>
        <div className="break-words text-soft">{a.text}</div>
        <div className="text-[13px] text-soft">
          {a.resolvedAt ? `${when.format(new Date(a.since))} bis ${when.format(new Date(a.resolvedAt))}` : `seit ${when.format(new Date(a.since))}`}
          {a.mutedBy && !a.resolvedAt && `, stumm geschaltet von ${a.mutedBy}`}
        </div>
        <Problem error={mute.error} />
      </div>
      {!a.resolvedAt && (
        <div className="flex shrink-0 gap-1">
          {a.target && (
            <Button
              aria-label={`${a.title}: ansehen`}
              onClick={() => {
                onClose();
                show(a.target!);
              }}
            >
              Ansehen
            </Button>
          )}
          {!readOnly && (
            <Button variant="ghost" icon={a.mutedBy ? <Bell size={16} /> : <BellOff size={16} />} disabled={mute.isPending} aria-label={`${a.title}: ${a.mutedBy ? 'wieder melden' : 'stumm schalten'}`} onClick={() => mute.mutate()}>
              {a.mutedBy ? 'Wieder melden' : 'Stumm'}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

function Section({ title, list, onClose }: { title: string; list: Alert[]; onClose: () => void }) {
  if (!list.length) return null;
  return (
    <section aria-label={title} className="mb-4">
      <h3 className="mb-1 font-semibold">
        {title} <span className="font-normal text-soft">{list.length}</span>
      </h3>
      <ul>
        {list.map((a) => (
          <Row key={a.key} alert={a} onClose={onClose} />
        ))}
      </ul>
    </section>
  );
}

export function AlertsButton() {
  const { data, error } = useAlerts();
  const doc = useStore((s) => s.doc);
  const tenantId = useSync((s) => s.tenantId);
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => void client.invalidateQueries({ queryKey: alertsKey(tenantId) }), AFTER_CHANGE);
    return () => clearTimeout(timer);
  }, [doc, tenantId, client]);
  const now = data?.alerts.filter((a) => !a.resolvedAt && !a.mutedBy) ?? [];
  const bad = now.filter((a) => a.level === 'bad').length;
  const count = now.filter((a) => a.level !== 'info').length;
  const close = () => setOpen(false);
  const label = count ? `${count} ${count === 1 ? 'Warnung' : 'Warnungen'}` : 'Keine Warnungen';
  return (
    <>
      <button
        type="button"
        aria-label={label}
        title={label}
        onClick={() => setOpen(true)}
        className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-sm font-semibold ${bad ? 'bg-bad/12 text-bad hover:bg-bad/20' : count ? 'bg-warn/12 text-warn hover:bg-warn/20' : 'hover:bg-sunk'}`}
      >
        {count ? <BellRing size={18} /> : <Bell size={18} />}
        {count > 0 && count}
      </button>
      {open && (
        <Dialog title="Warnungen" onClose={close} wide>
          <Problem error={error} />
          {data && !now.length && <p className="py-6 text-center text-soft">Gerade gibt es nichts zu melden. Ausfälle erkennt InfraDesk nur bei Geräten, die unter „Anbindungen“ regelmäßig abgerufen werden.</p>}
          {LEVELS.map((l) => (
            <Section key={l} title={LEVEL[l].title} list={now.filter((a) => a.level === l)} onClose={close} />
          ))}
          <Section title="Stumm geschaltet" list={data?.alerts.filter((a) => !a.resolvedAt && a.mutedBy) ?? []} onClose={close} />
          <Section title="Behoben in den letzten 14 Tagen" list={data?.alerts.filter((a) => a.resolvedAt) ?? []} onClose={close} />
        </Dialog>
      )}
    </>
  );
}

/** Zahl der Warnungen in der Kundenliste */
export function AlertCount({ tenantId }: { tenantId: string }) {
  const { data } = useQuery({ queryKey: ['alert-counts'], staleTime: 10_000, queryFn: () => api<Record<string, { bad: number; warn: number }>>('GET', '/alerts') });
  const { bad = 0, warn = 0 } = data?.[tenantId] ?? {};
  if (!bad && !warn) return null;
  return (
    <span className={`rounded-full px-2 text-[13px] font-semibold ${bad ? 'bg-bad/12 text-bad' : 'bg-warn/12 text-warn'}`} title={`${bad} ausgefallen, ${warn} bald kümmern`}>
      {bad + warn}
    </span>
  );
}
