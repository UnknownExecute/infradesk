import { AlertTriangle, Map as MapIcon, Network, Plus } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { networkConflicts, siteImpact } from '@infradesk/model';
import { removeSelection, useStore } from '../model/store';
import { Button, Segmented } from '../ui/kit';
import type { Insets } from '../ui/usePanZoom';
import { addSite } from './actions';
import { MapView } from './MapView';
import { SchemaView } from './SchemaView';

export const sitesInsets = (panel: boolean): Insets =>
  window.innerWidth < 800 ? { l: 12, r: 12, t: 120, b: panel ? window.innerHeight * 0.42 : 70 } : { l: 40, r: panel ? 380 : 70, t: 130, b: 60 };

/** Ebene über den Raumplänen: alle Standorte mit ihren Firewalls und Tunneln */
export function SitesView() {
  const doc = useStore((s) => s.doc);
  const mode = useStore((s) => s.sitesMode);
  const outageId = useStore((s) => s.outageId);
  const { set, select, showSites } = useStore.getState();
  const impact = useMemo(() => (outageId ? siteImpact(doc, outageId) : { tunnels: new Set<string>(), cut: new Set<string>(), internet: new Set<string>() }), [doc, outageId]);
  const conflicts = useMemo(() => networkConflicts(doc), [doc]);
  const marked = useMemo(() => new Set(conflicts.flatMap((c) => [c.a.id, c.b.id])), [conflicts]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest('input,textarea,select,dialog')) return;
      const { selection } = useStore.getState();
      if (e.key === 'Escape') set({ selection: undefined, outageId: undefined });
      if ((e.key === 'Delete' || e.key === 'Backspace') && (selection?.type === 'tunnel' || selection?.type === 'uplink')) removeSelection(selection);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [set]);

  const first = conflicts[0];
  return (
    <div className="absolute inset-0">
      {mode === 'map' ? <MapView impact={impact} conflicts={marked} /> : <SchemaView impact={impact} conflicts={marked} />}
      <div className="pointer-events-none absolute top-[68px] left-4 z-10 flex flex-wrap items-start gap-2 *:pointer-events-auto">
        <div className="float p-1">
          <Segmented
            label="Ansicht"
            value={mode}
            onChange={showSites}
            options={[
              { id: 'schema', label: 'Schema', icon: <Network size={16} /> },
              { id: 'map', label: 'Karte', icon: <MapIcon size={16} /> },
            ]}
          />
        </div>
        <div className="float p-1">
          <Button variant="ghost" icon={<Plus size={16} />} onClick={() => addSite()}>
            Standort
          </Button>
        </div>
        {first && (
          <button type="button" onClick={() => select({ type: 'site', id: first.b.id })} className="float flex min-h-11 items-center gap-2 px-3 text-left text-sm font-medium text-bad">
            <AlertTriangle size={17} className="shrink-0" />
            {first.a.name} und {first.b.name} nutzen denselben IP-Bereich{conflicts.length > 1 && `, ${conflicts.length - 1} weitere`}
          </button>
        )}
      </div>
    </div>
  );
}
