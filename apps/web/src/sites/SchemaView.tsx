import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { deviceType, tunnelEnd, tunnelName, type Pt, type SiteImpact } from '@infradesk/model';
import { locked, useStore } from '../model/store';
import { MARK } from '../ui/kit';
import { drag, usePanZoom } from '../ui/usePanZoom';
import { ZoomBar } from '../plan/PlanView';
import { addTunnel, changeSite, openPlan } from './actions';
import { CARD, bends, layout, type Node } from './layout';
import { GatewayMark, MiniPlan, STATUS_COLOR, TunnelShape, arc, fitPlan, linkState } from './shapes';
import { sitesInsets } from './SitesView';

const MINI = { x: 10, y: 10, w: CARD.w - 20, h: 104 };
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function SchemaView({ impact, conflicts }: { impact: SiteImpact; conflicts: Set<string> }) {
  const doc = useStore((s) => s.doc);
  const selection = useStore((s) => s.selection);
  const preview = useStore((s) => s.preview);
  const outageId = useStore((s) => s.outageId);
  const { set, select, endGesture } = useStore.getState();
  const { ref, cam, fit, toWorld, startPan, zoomBy, multi } = usePanZoom(0.15, 6);
  const [pulling, setPulling] = useState<{ from: string; at: Pt; to: Pt; over?: string }>();
  const nodes = useMemo(() => layout(doc), [doc]);
  const bend = useMemo(() => bends(doc, 34), [doc]);
  const k = cam.k;

  const fitAll = useCallback(
    (ms = 420) => {
      const s = useStore.getState();
      const list = layout(s.doc);
      const x = Math.min(...list.map((n) => n.x)) - CARD.w / 2 - 50;
      const y = Math.min(...list.map((n) => n.y)) - CARD.h / 2 - 50;
      return fit({ x, y, w: Math.max(...list.map((n) => n.x)) + CARD.w / 2 + 50 - x, h: Math.max(...list.map((n) => n.y)) + CARD.h / 2 + 50 - y }, sitesInsets(!!s.selection), ms);
    },
    [fit],
  );
  const count = nodes.length;
  useLayoutEffect(() => void fitAll(0), [fitAll, count]);

  // Verdeckt das Detailfeld einen Standort, rückt das Schema zur Seite
  const chosen = selection?.id;
  useEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    const cards = [...(ref.current?.querySelectorAll('[data-site]') ?? [])];
    if (chosen && r && r.width >= 800 && cards.some((c) => c.getBoundingClientRect().right > r.right - 372)) void fitAll();
  }, [chosen, fitAll, ref]);

  /** Firewall oder Standort unter dem Zeiger */
  const endAt = (ev: PointerEvent) => document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-end]')?.getAttribute('data-end') ?? undefined;
  const pull = (e: React.PointerEvent, from: string, at: Pt, onClick: () => void) => {
    if (e.button === 2) return;
    e.stopPropagation();
    const start = { x: e.clientX, y: e.clientY };
    let moved = false;
    drag(e, {
      move: (ev) => {
        if (multi.current) return setPulling(undefined);
        if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 5) return;
        moved = true;
        const over = endAt(ev);
        setPulling({ from, at, to: toWorld(ev.clientX, ev.clientY), over: over === from ? undefined : over });
      },
      end: (ev, cancelled) => {
        setPulling(undefined);
        if (cancelled || multi.current) return;
        if (!moved) return onClick();
        const over = endAt(ev);
        if (over && over !== from) addTunnel(from, over);
      },
    });
  };

  const enter = (n: Node) => {
    if (outageId) return openPlan(n.site.id);
    void fit({ x: n.x - MINI.w / 2, y: n.y - CARD.h / 2, w: MINI.w, h: MINI.h }, { l: 20, r: 20, t: 20, b: 20 }, 480).then(() => openPlan(n.site.id));
  };
  const move = (e: React.PointerEvent, n: Node, onClick: () => void) => {
    if (e.button === 2) return;
    e.stopPropagation();
    if (locked()) return startPan(e, onClick);
    const start = toWorld(e.clientX, e.clientY);
    const tag = `pos-${e.timeStamp}`;
    let moved = false;
    drag(e, {
      move: (ev) => {
        if (multi.current) return;
        const p = toWorld(ev.clientX, ev.clientY);
        if (!moved && Math.hypot(p.x - start.x, p.y - start.y) * k < 5) return;
        moved = true;
        changeSite(n.site.id, { x: Math.round((n.x + p.x - start.x) / 10) * 10, y: Math.round((n.y + p.y - start.y) / 10) * 10 }, tag);
      },
      end: () => (moved ? endGesture() : onClick()),
    });
  };

  const where = (id: string): Pt | undefined => {
    for (const n of nodes) {
      const port = n.ports.find((p) => p.device.id === id);
      if (port) return port.at;
      if (n.site.id === id) return n;
    }
    return undefined;
  };
  const failed = doc.devices.find((d) => d.id === outageId);
  const pulledSite = pulling && tunnelEnd(doc, pulling.from)?.siteId;
  const mark = (id: string) => preview?.marks.get(id) && MARK[preview.marks.get(id)!];

  return (
    <>
      <svg ref={ref} className="scene size-full" role="group" aria-label="Standorte im Schema" style={{ cursor: 'grab' }} onPointerDown={(e) => e.button !== 2 && startPan(e, () => set({ selection: undefined }))}>
        <defs>
          <pattern id="dots" width="40" height="40" patternUnits="userSpaceOnUse" patternTransform={`translate(${cam.x} ${cam.y}) scale(${k})`}>
            <circle cx="20" cy="20" r="1.6" fill="var(--ink)" fillOpacity=".13" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#dots)" />
        <g transform={`translate(${cam.x} ${cam.y}) scale(${k})`}>
          {doc.tunnels.map((t) => {
            const [a, b] = [where(t.a), where(t.b)];
            if (!a || !b) return null;
            const path = arc(a, b, bend.get(t.id) ?? 0);
            return <TunnelShape key={t.id} tunnel={t} {...path} name={tunnelName(doc, t)} state={linkState(t, impact.tunnels)} selected={selection?.type === 'tunnel' && selection.id === t.id} mark={mark(t.id)} onPick={(e) => ('pointerId' in e ? (e.stopPropagation(), startPan(e, () => select({ type: 'tunnel', id: t.id }))) : select({ type: 'tunnel', id: t.id }))} />;
          })}
          {nodes.map((n) => {
            const lines = doc.uplinks.filter((u) => u.siteId === n.site.id);
            const off = impact.cut.has(n.site.id);
            const mini = fitPlan(n.plan, MINI.w, MINI.h);
            const pick = () => select({ type: 'site', id: n.site.id });
            const isSel = selection?.type === 'site' && selection.id === n.site.id;
            const racks = n.plan.items.filter((i) => i.rack).length;
            const desks = n.plan.items.filter((i) => i.kind === 'desk').length;
            const border = pulling?.over === n.site.id ? 'var(--trace)' : (mark(n.site.id) ?? (isSel ? 'var(--trace)' : off ? STATUS_COLOR.down : 'var(--line)'));
            return (
              <g key={n.site.id} data-site={n.site.name} transform={`translate(${n.x - CARD.w / 2} ${n.y - CARD.h / 2})`}>
                <g data-end={n.site.id} role="button" tabIndex={0} aria-label={`Standort ${n.site.name}`} style={{ cursor: 'pointer', outline: 'none' }} onPointerDown={(e) => move(e, n, pick)} onKeyDown={(e) => e.key === 'Enter' && pick()}>
                  <rect x="4" y="8" width={CARD.w} height={CARD.h} rx="16" fill="#000" opacity=".13" />
                  <rect width={CARD.w} height={CARD.h} rx="16" fill="var(--panel)" stroke={border} strokeWidth={isSel || off || pulling?.over === n.site.id || mark(n.site.id) ? 3 : 1.5} />
                  <text x="16" y="140" fontSize="18" fontWeight="700" fill="var(--ink)">
                    {cut(n.site.name, 26)}
                  </text>
                  <text x="16" y="160" fontSize="13" fill={conflicts.has(n.site.id) ? 'var(--bad)' : 'var(--soft)'} fontWeight={conflicts.has(n.site.id) ? 600 : 400}>
                    {cut(n.site.networks.join(', ') || 'Noch kein IP-Bereich', 38)}
                  </text>
                  <text x="16" y="179" fontSize="13" fill="var(--soft)">
                    {racks} {racks === 1 ? 'Schrank' : 'Schränke'}, {desks} {desks === 1 ? 'Platz' : 'Plätze'}
                  </text>
                  <g transform="translate(16 197)">
                    {lines.slice(0, 2).map((u, i) => (
                      <g key={u.id} transform={`translate(${i * 126} 0)`}>
                        <circle cx="4" cy="-4" r="4" fill={STATUS_COLOR[linkState(u, new Set([...(outageId === u.id || failed?.id === u.deviceId ? [u.id] : [])]))]} />
                        <text x="13" fontSize="13" fill="var(--ink)">
                          {cut(u.name, i === 0 && lines.length === 1 ? 30 : 15)}
                        </text>
                      </g>
                    ))}
                    {!lines.length && (
                      <text fontSize="13" fill="var(--soft)">
                        Keine Internetleitung eingetragen
                      </text>
                    )}
                    {lines.length > 2 && (
                      <text x={CARD.w - 32} y="-60" fontSize="13" textAnchor="end" fill="var(--soft)">
                        {lines.length} Leitungen
                      </text>
                    )}
                  </g>
                </g>
                <g role="button" tabIndex={0} aria-label={`Raumplan ${n.site.name} öffnen`} data-end={n.site.id} className="group" style={{ cursor: 'zoom-in', outline: 'none' }} onPointerDown={(e) => move(e, n, () => enter(n))} onKeyDown={(e) => e.key === 'Enter' && enter(n)}>
                  <svg x={MINI.x} y={MINI.y} width={MINI.w} height={MINI.h}>
                    <rect width={MINI.w} height={MINI.h} rx="10" fill="var(--ground)" />
                    {mini ? (
                      <g transform={mini}>
                        <MiniPlan plan={n.plan} />
                      </g>
                    ) : (
                      <text x={MINI.w / 2} y={MINI.h / 2 + 5} fontSize="14" fontWeight="600" textAnchor="middle" fill="var(--soft)">
                        Raumplan zeichnen
                      </text>
                    )}
                    <rect x="1" y="1" width={MINI.w - 2} height={MINI.h - 2} rx="9" fill="none" stroke="var(--trace)" strokeWidth="2.5" className="opacity-0 transition-opacity group-hover:opacity-100" />
                  </svg>
                </g>
                {off && (
                  <g transform={`translate(${CARD.w / 2} ${MINI.y + MINI.h / 2})`} pointerEvents="none">
                    <rect x="-66" y="-14" width="132" height="28" rx="14" fill={STATUS_COLOR.down} />
                    <text y="4.6" fontSize="13" fontWeight="700" textAnchor="middle" fill="#fff">
                      Abgeschnitten
                    </text>
                  </g>
                )}
              </g>
            );
          })}
          {nodes.flatMap((n) =>
            n.ports.map(({ device, at, out }) => {
              const over = pulling?.over === device.id;
              const isSel = selection?.type === 'device' && selection.id === device.id;
              return (
                <g key={device.id} transform={`translate(${at.x} ${at.y})`} data-end={device.id} data-gateway={device.name} role="button" tabIndex={0} aria-label={`${device.name}, Tunnel ziehen`} style={{ cursor: locked() ? 'pointer' : 'crosshair', outline: 'none' }}
                  onPointerDown={(e) => pull(e, device.id, at, () => select({ type: 'device', id: device.id }))}
                  onKeyDown={(e) => e.key === 'Enter' && select({ type: 'device', id: device.id })}
                >
                  <circle r="26" fill="transparent" />
                  {(isSel || over || mark(device.id)) && <circle r="24" fill="none" stroke={mark(device.id) ?? 'var(--trace)'} strokeWidth="4" />}
                  <GatewayMark category={deviceType(device.typeId).category} fill={device.id === outageId ? STATUS_COLOR.down : undefined} />
                  <text x={out.x * 27} y={out.y > 0 ? 36 : out.y < 0 ? -26 : 34} textAnchor={out.x > 0 ? 'start' : out.x < 0 ? 'end' : 'middle'} fontSize="13" fontWeight="600" fill="var(--ink)" stroke="var(--ground)" strokeWidth="4" paintOrder="stroke">
                    {device.name}
                  </text>
                </g>
              );
            }),
          )}
          {pulling && (
            <g pointerEvents="none" data-pulling>
              <path d={`M${pulling.at.x} ${pulling.at.y}L${pulling.to.x} ${pulling.to.y}`} stroke={pulling.over && tunnelEnd(doc, pulling.over)?.siteId === pulledSite ? 'var(--soft)' : 'var(--trace)'} strokeWidth={5 / k} strokeLinecap="round" strokeDasharray={`${2 / k} ${10 / k}`} />
            </g>
          )}
        </g>
      </svg>
      <ZoomBar onZoom={zoomBy} onFit={() => void fitAll()} shifted={!!selection} />
    </>
  );
}

