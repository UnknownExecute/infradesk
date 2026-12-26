import { AlertTriangle, AppWindow, Cable, Eye, FileText, History, Monitor, Moon, MoreHorizontal, PencilRuler, Redo2, Search, Server, Globe2, Map as MapIcon, Waypoints, Sun, Tag, Undo2, Users, Wifi, Wrench } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { stateQuery } from './api';
import { MAIN, siteIdOf, siteList, sitePlan, tunnelName } from '@infradesk/model';
import { changeSite, openPlan } from './sites/actions';
import { SitesView } from './sites/SitesView';
import { backup, readBackup } from './model/files';
import { FileDialog } from './panels/files';
import { DocsView } from './views/docs';
import { locked, sayLocked, startEmpty, useStore, type Layer, type View } from './model/store';
import { AccountDialog, EnableLoginDialog, logout, UsersDialog } from './panels/access';
import { SyncStatus, TenantMenu } from './panels/tenants';
import { AlertsButton } from './panels/alerts';
import { AiDialog, PreviewBar, ProposalsButton } from './panels/ai';
import { ConnectDialog, SearchDialog, TaskDialog } from './panels/dialogs';
import { Inspector } from './panels/Inspector';
import { TraceStrip } from './panels/TraceStrip';
import { PlanView } from './plan/PlanView';
import { RackView } from './rack/RackView';
import { Button, daysUntil, IconButton, Segmented } from './ui/kit';
import type { Theme } from './ui/useTheme';
import { LogView } from './views/LogView';
import { ServiceDialog, ServicesView } from './views/services';
import { CablesView, DevicesView, downloadBlob, MaintenanceView, PeopleView } from './views/tables';

const NAV: { id: View; label: string; icon: typeof MapIcon }[] = [
  { id: 'sites', label: 'Standorte', icon: Globe2 },
  { id: 'plan', label: 'Raumplan', icon: MapIcon },
  { id: 'rack', label: 'Schränke', icon: Server },
  { id: 'services', label: 'Dienste', icon: AppWindow },
  { id: 'cables', label: 'Verkabelung', icon: Cable },
  { id: 'devices', label: 'Geräte', icon: Monitor },
  { id: 'people', label: 'Personen', icon: Users },
  { id: 'maintenance', label: 'Wartung', icon: Wrench },
  { id: 'docs', label: 'Doku', icon: FileText },
  { id: 'log', label: 'Protokoll', icon: History },
];
const LAYERS: { id: Layer; label: string; icon: typeof MapIcon }[] = [
  { id: 'cables', label: 'Kabel', icon: Cable },
  { id: 'names', label: 'Namen', icon: Tag },
  { id: 'wifi', label: 'WLAN', icon: Wifi },
  { id: 'service', label: 'Wartung', icon: Wrench },
  { id: 'links', label: 'Tunnel', icon: Waypoints },
];

function Menu() {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [dialog, setDialog] = useState<'ai' | 'account' | 'users' | 'enable'>();
  const login = useQuery({ ...stateQuery, refetchOnWindowFocus: false }).data?.login;
  const admin = useStore((s) => s.admin);
  const readOnly = useStore((s) => s.readOnly);
  const box = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) return setConfirm(false);
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  const entry = 'block min-h-10 w-full rounded-lg px-3 text-left text-sm hover:bg-sunk';
  const run = (fn: () => void) => () => (setOpen(false), fn());
  const say = useStore.getState().say;
  const save = async () => {
    const { preview, doc } = useStore.getState();
    try {
      downloadBlob(`infradesk-${new Date().toLocaleDateString('sv')}.json`, await backup(preview?.before ?? doc));
    } catch (e) {
      say(`Sicherung nicht erstellt: ${(e as Error).message}`);
    }
  };
  const close = () => setDialog(undefined);
  return (
    <div ref={box} className="relative">
      <IconButton label="Weitere Aktionen" aria-expanded={open} onClick={() => setOpen(!open)}>
        <MoreHorizontal size={19} />
      </IconButton>
      <input
        ref={file}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          say('Sicherung wird geladen …');
          try {
            const found = await readBackup(await f.text());
            if (!found) return say('Diese Datei ist keine gültige InfraDesk-Sicherung.');
            // Die Sicherung ersetzt den Plan, nicht den Kunden
            useStore.getState().replaceDoc({ ...found.doc, company: useStore.getState().doc.company });
            say(found.missing ? `Sicherung geladen. ${found.missing} Fotos oder Dokumente sind in der Datei nicht enthalten.` : 'Sicherung geladen.');
          } catch (e) {
            say(`Sicherung nicht geladen: ${(e as Error).message}`);
          }
        }}
      />
      {dialog === 'ai' && <AiDialog onClose={close} />}
      {dialog === 'account' && <AccountDialog onClose={close} />}
      {dialog === 'users' && <UsersDialog onClose={close} />}
      {dialog === 'enable' && <EnableLoginDialog onClose={close} />}
      {open && (
        <div className="float absolute top-11 right-0 z-50 w-64 p-1.5">
          {confirm ? (
            <div className="p-2 text-sm">
              <p className="mb-3">Der aktuelle Plan wird ersetzt. Mit Rückgängig holst du ihn zurück, solange die Seite offen ist.</p>
              <div className="flex gap-2">
                <Button variant="solid" onClick={run(startEmpty)}>
                  Ersetzen
                </Button>
                <Button onClick={() => setConfirm(false)}>Abbrechen</Button>
              </div>
            </div>
          ) : (
            <>
              <button type="button" className={entry} onClick={run(() => void save())}>
                Als Datei sichern
              </button>
              {!readOnly && (
                <>
                  <button type="button" className={entry} onClick={run(() => file.current?.click())}>
                    Sicherung laden
                  </button>
                  <button type="button" className={entry} onClick={() => setConfirm(true)}>
                    Leeren Plan beginnen
                  </button>
                </>
              )}
              <button type="button" className={entry} onClick={run(() => setDialog('ai'))}>
                KI-Zugriff
              </button>
              <hr className="my-1.5 border-line" />
              {login && admin && (
                <button type="button" className={entry} onClick={run(() => setDialog('users'))}>
                  Benutzer und Rechte
                </button>
              )}
              {login === false && (
                <button type="button" className={entry} onClick={run(() => setDialog('enable'))}>
                  Anmeldung einrichten
                </button>
              )}
              <button type="button" className={entry} onClick={run(() => setDialog('account'))}>
                {login ? 'Dein Konto' : 'Deinen Namen ändern'}
              </button>
              {login && (
                <button type="button" className={entry} onClick={run(logout)}>
                  Abmelden
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function PlanControls() {
  const editing = useStore((s) => s.editing);
  const layers = useStore((s) => s.layers);
  const siteId = useStore((s) => s.siteId);
  const full = useStore((s) => s.doc);
  const doc = sitePlan(full, siteId);
  const sites = siteList(full);
  const { set, update, endGesture } = useStore.getState();
  return (
    <div className={`pointer-events-none absolute top-[68px] z-10 flex flex-wrap items-start gap-2 *:pointer-events-auto max-[799px]:left-3 ${editing ? 'left-[244px]' : 'left-4'}`}>
      <div className="float p-1">
        <Segmented
          label="Modus"
          value={editing ? 'edit' : 'view'}
          onChange={(v) => (v === 'edit' && locked() ? sayLocked() : set({ editing: v === 'edit', selection: undefined, traced: undefined, outageId: undefined }))}
          options={[
            { id: 'view', label: 'Ansehen', icon: <Eye size={16} /> },
            { id: 'edit', label: 'Einrichten', icon: <PencilRuler size={16} /> },
          ]}
        />
      </div>
      <div className="float flex p-1 max-[799px]:hidden" role="group" aria-label="Ebenen">
        {LAYERS.filter((l) => l.id !== 'links' || full.tunnels.length + full.uplinks.length > 0).map((l) => (
          <button key={l.id} type="button" aria-pressed={layers[l.id]} onClick={() => set({ layers: { ...layers, [l.id]: !layers[l.id] } })} className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium hover:bg-sunk ${layers[l.id] ? '' : 'text-soft line-through decoration-1'}`}>
            <l.icon size={16} />
            {l.label}
          </button>
        ))}
      </div>
      {sites.length > 1 && (
        <div className="float p-1">
          <select aria-label="Standort wählen" className="min-h-9 max-w-44 rounded-lg bg-transparent px-2 text-sm font-semibold hover:bg-sunk" value={siteId} onChange={(e) => openPlan(e.target.value)}>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {editing && (
        <div className="float flex p-1 max-[1199px]:hidden">
          {(['company', 'floor'] as const).map((k) => (
            <input key={k} aria-label={k === 'company' ? 'Firma' : 'Etage'} className="min-h-9 w-32 rounded-lg bg-transparent px-2 text-sm font-medium hover:bg-sunk" value={doc[k]} onBlur={endGesture} onChange={(e) => (k === 'floor' && siteId !== MAIN ? changeSite(siteId, { floor: e.target.value }, 'floor') : update((d) => void (d[k] = e.target.value), k))} />
          ))}
        </div>
      )}
    </div>
  );
}

export function App({ theme: { dark, toggle } }: { theme: Theme }) {
  const view = useStore((s) => s.view);
  const doc = useStore((s) => s.doc);
  const canUndo = useStore((s) => s.past.length > 0 && !s.preview);
  const canRedo = useStore((s) => s.future.length > 0 && !s.preview);
  const preview = useStore((s) => s.preview);
  const selection = useStore((s) => s.selection);
  const editing = useStore((s) => s.editing);
  const connectFrom = useStore((s) => s.connectFrom);
  const searchOpen = useStore((s) => s.searchOpen);
  const taskId = useStore((s) => s.taskId);
  const serviceId = useStore((s) => s.serviceId);
  const fileId = useStore((s) => s.fileId);
  const toast = useStore((s) => s.toast);
  const outageId = useStore((s) => s.outageId);
  const { set, undo, redo } = useStore.getState();
  const cameFrom = useRef<string>(undefined);
  const last = useRef(view);
  if (last.current !== view) {
    cameFrom.current = last.current === 'rack' ? useStore.getState().rackId : undefined;
    last.current = view;
  }

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const typing = e.target instanceof HTMLElement && e.target.closest('input,textarea,select');
      const k = e.key.toLowerCase();
      if (mod && k === 'k') {
        e.preventDefault();
        if (!document.querySelector('dialog[open]')) set({ searchOpen: true });
      }
      if (typing || document.querySelector('dialog[open]')) return;
      if (mod && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      }
      if (mod && k === 'y') {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [set, undo, redo]);

  const overdue = doc.tasks.filter((t) => daysUntil(t.due) < 0).length;
  const siteId = useStore((s) => s.siteId);
  const canvas = view === 'plan' || view === 'rack' || view === 'sites';
  const failedLink = doc.tunnels.find((t) => t.id === outageId);
  const failed = failedLink ? `Tunnel ${tunnelName(doc, failedLink)}` : [...doc.devices, ...doc.uplinks].find((d) => d.id === outageId)?.name;

  return (
    <div className="relative h-full overflow-hidden">
      {view === 'sites' && <SitesView />}
      {view === 'plan' && <PlanView key={siteId} fromRack={cameFrom.current} />}
      {view === 'rack' && <RackView />}
      {view === 'services' && <ServicesView />}
      {view === 'cables' && <CablesView />}
      {view === 'devices' && <DevicesView />}
      {view === 'people' && <PeopleView />}
      {view === 'maintenance' && <MaintenanceView />}
      {view === 'docs' && <DocsView />}
      {view === 'log' && <LogView />}

      <header className="absolute inset-x-0 top-0 z-30 flex h-14 items-center gap-1 border-b border-line bg-panel px-3 print:hidden">
        <button type="button" onClick={() => set({ view: 'plan' })} className="flex shrink-0 items-center" aria-label="Zum Raumplan">
          <svg viewBox="0 0 32 32" className="size-8" aria-hidden>
            <rect width="32" height="32" rx="7" fill="#ff4a1c" />
            <path d="M8 8h16v12h-4v4h-8v-4H8z" fill="#fff" />
            <path d="M12 11v4M16 11v4M20 11v4" stroke="#ff4a1c" strokeWidth="1.8" />
          </svg>
        </button>
        <TenantMenu />
        <nav aria-label="Bereiche" className="flex min-w-0 flex-1 gap-0.5 overflow-x-auto">
          {NAV.map((n) => (
            <button
              key={n.id}
              type="button"
              aria-current={view === n.id ? 'page' : undefined}
              title={n.label}
              onClick={() => set({ view: n.id, ...(n.id === 'plan' && view === 'rack' ? { siteId: siteIdOf(doc.items.find((i) => i.id === useStore.getState().rackId)) } : {}), ...((n.id === 'plan' && view !== 'sites') || n.id === 'rack' ? {} : { selection: undefined }) })}
              className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium ${view === n.id ? 'bg-ink text-panel' : 'hover:bg-sunk'}`}
            >
              <n.icon size={17} />
              <span className="max-[1549px]:sr-only">{n.label}</span>
              {n.id === 'maintenance' && overdue > 0 && (
                <span className="grid size-5 place-items-center rounded-full bg-[#c21d2e] text-[13px] font-semibold text-white" title={`${overdue} überfällig`}>
                  {overdue}
                </span>
              )}
            </button>
          ))}
        </nav>
        <SyncStatus />
        <ProposalsButton />
        <AlertsButton />
        <button type="button" onClick={() => set({ searchOpen: true })} className="inline-flex min-h-9 items-center gap-2 rounded-lg bg-sunk px-3 text-sm text-soft hover:text-ink" aria-label="Suchen">
          <Search size={16} />
          <span className="max-[1699px]:hidden">Suchen</span>
          <kbd className="font-sans text-[13px] max-[1699px]:hidden">Strg K</kbd>
        </button>
        <IconButton label="Rückgängig (Strg Z)" disabled={!canUndo} onClick={undo} className="max-[599px]:hidden">
          <Undo2 size={18} />
        </IconButton>
        <IconButton label="Wiederholen (Strg Y)" disabled={!canRedo} onClick={redo} className="max-[599px]:hidden">
          <Redo2 size={18} />
        </IconButton>
        <IconButton label={dark ? 'Helles Design' : 'Dunkles Design'} onClick={toggle} className="max-[599px]:hidden">
          {dark ? <Sun size={18} /> : <Moon size={18} />}
        </IconButton>
        <Menu />
      </header>

      {view === 'plan' && <PlanControls />}
      {canvas && <Inspector />}
      {(canvas || preview) && (
        <div className={`pointer-events-none absolute bottom-4 z-10 flex flex-col items-center gap-2 *:pointer-events-auto max-[799px]:right-2 max-[799px]:left-2 ${selection ? 'right-[440px] max-[799px]:bottom-[44dvh]' : 'right-20'} ${view === 'rack' || (view === 'plan' && editing) ? 'left-[244px]' : 'left-4'}`}>
          {failed ? (
            <div className="float rise flex items-center gap-3 py-2 pr-2 pl-4 text-sm" role="status">
              <AlertTriangle size={18} className="text-bad" />
              <span>
                Ausfall von <b>{failed}</b> wird durchgespielt
              </span>
              <Button onClick={() => set({ outageId: undefined })}>Beenden</Button>
            </div>
          ) : (
            canvas && <TraceStrip />
          )}
          <PreviewBar />
        </div>
      )}

      {connectFrom && <ConnectDialog key={connectFrom} from={connectFrom} />}
      {searchOpen && <SearchDialog />}
      {serviceId && <ServiceDialog key={serviceId} id={serviceId} />}
      {fileId && <FileDialog key={fileId} id={fileId} />}
      {taskId && <TaskDialog key={taskId} id={taskId} />}
      {toast && (
        <div role="status" className="rise fixed print:hidden bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-panel shadow-xl">
          {toast.text}
        </div>
      )}
    </div>
  );
}
