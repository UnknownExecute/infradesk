import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { deviceType, gatewaysOf, siteList, sitePlan, tunnelEnd, tunnelName, type Pt, type Site, type SiteImpact } from '@infradesk/model';
import { locked, useStore } from '../model/store';
import { bounds } from '../plan/geometry';
import { ZoomBar } from '../plan/PlanView';
import { MARK } from '../ui/kit';
import { drag, usePanZoom, type Camera } from '../ui/usePanZoom';
import { changeSite, openPlan } from './actions';
import { MAX_TILE_ZOOM, TILE, around, centimetre, project, tileUrl, unproject } from './geo';
import { bends } from './layout';
import { GatewayMark, MiniPlan, STATUS_COLOR, TunnelShape, arc, linkState } from './shapes';
import { sitesInsets } from './SitesView';

interface Tile {
  z: number;
  x: number;
  y: number;
}
/** Kacheln, die gerade im Fenster liegen */
function visible(cam: Camera, w: number, h: number, z: number): Tile[] {
  const n = 2 ** z;
  const size = (TILE * cam.k) / n;
  const out: Tile[] = [];
  for (let y = Math.max(0, Math.floor(-cam.y / size)); y <= Math.min(n - 1, Math.floor((h - cam.y) / size)); y++)
    for (let x = Math.max(0, Math.floor(-cam.x / size)); x <= Math.min(n - 1, Math.floor((w - cam.x) / size)); x++) out.push({ z, x, y });
  return out;
}

function Tiles({ cam, size, onState }: { cam: Camera; size: { w: number; h: number }; onState: (ok: boolean) => void }) {
  const wanted = Math.min(MAX_TILE_ZOOM, Math.max(0, Math.round(Math.log2(cam.k))));
  // Erst laden, wenn die Kamerafahrt zur Ruhe kommt. So werden Zwischenstufen nicht geladen.
  const [z, setZ] = useState(wanted);
  useEffect(() => {
    const t = setTimeout(() => setZ(wanted), 120);
    return () => clearTimeout(t);
  }, [wanted]);
  const list = visible(cam, size.w, size.h, z);
  // Bis die neue Stufe da ist, bleibt die vorige darunter liegen
  const shown = useRef<{ z: number; list: Tile[]; under: Tile[] }>({ z, list, under: [] });
  if (shown.current.z !== z) shown.current = { z, list, under: shown.current.list };
  shown.current.list = list;
  // Weit herausgezoomt wären es zu viele alte Kacheln
  const under = Math.abs((shown.current.under[0]?.z ?? z) - z) <= 3 ? shown.current.under : [];
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden dark:brightness-90 dark:hue-rotate-180 dark:invert" aria-hidden>
      {[...under, ...list].map((t) => {
        const s = (TILE * cam.k) / 2 ** t.z;
        const [l, top] = [Math.round(cam.x + t.x * s), Math.round(cam.y + t.y * s)];
        return (
          <img
            key={`${t.z}/${t.x}/${t.y}`}
            src={tileUrl(t.z, t.x, t.y)}
            alt=""
            draggable={false}
            onLoad={() => onState(true)}
            onError={(e) => ((e.currentTarget.style.visibility = 'hidden'), onState(false))}
            className="absolute max-w-none"
            style={{ left: l, top, width: Math.round(cam.x + (t.x + 1) * s) - l, height: Math.round(cam.y + (t.y + 1) * s) - top }}
          />
        );
      })}
    </div>
  );
}

const located = (s: Site): s is Site & { lat: number; lon: number } => s.lat !== undefined && s.lon !== undefined;

export function MapView({ impact, conflicts }: { impact: SiteImpact; conflicts: Set<string> }) {
  const doc = useStore((s) => s.doc);
  const selection = useStore((s) => s.selection);
  const preview = useStore((s) => s.preview);
  const { set, select, say, endGesture } = useStore.getState();
  const { ref, cam, fit, toWorld, startPan, zoomBy, multi } = usePanZoom(4, 2 ** 23);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [online, setOnline] = useState(true);
  const [dropping, setDropping] = useState<{ site: Site; x: number; y: number }>();
  const sites = siteList(doc);
  const placed = sites.filter(located);
  const missing = sites.filter((s) => !located(s));
  const bend = useMemo(() => bends(doc, 40), [doc]);
  const zoom = useRef(cam.k);
  zoom.current = cam.k;
  const screen = (p: Pt) => ({ x: cam.x + p.x * cam.k, y: cam.y + p.y * cam.k });
  const ground = new Map(placed.map((s) => [s.id, screen(project(s.lat, s.lon))]));
  /** Zeichen des Standorts. Liegt der Grundriss sichtbar auf der Karte, steht es darüber. */
  const at = new Map(
    placed.map((s) => {
      const p = ground.get(s.id)!;
      const plan = sitePlan(doc, s.id);
      const b = bounds(plan);
      const a = ((s.turn ?? 0) * Math.PI) / 180;
      const half = ((Math.abs(b.w * Math.sin(a)) + Math.abs(b.h * Math.cos(a))) / 2) * centimetre(s.lat) * cam.k;
      return [s.id, plan.rooms.length && half > 14 ? { x: p.x, y: p.y - half - 72 } : p];
    }),
  );

  useLayoutEffect(() => {
    const el = ref.current!;
    const watch = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    watch.observe(el);
    return () => watch.disconnect();
  }, [ref]);

  const fitAll = useCallback(
    (ms = 420) => {
      const s = useStore.getState();
      return fit(around(siteList(s.doc).filter(located).map((x) => project(x.lat, x.lon))), sitesInsets(!!s.selection), ms);
    },
    [fit],
  );
  useLayoutEffect(() => void fitAll(0), [fitAll]);

  // Wer eine Adresse sucht, soll das Ergebnis auch sehen
  const chosen = selection?.type === 'site' ? placed.find((s) => s.id === selection.id) : undefined;
  const lookup = useStore((s) => s.mapFocus);
  useEffect(() => {
    const s = useStore.getState();
    const site = siteList(s.doc).find((x) => x.id === s.mapFocus);
    if (!site || !located(site)) return;
    void fit(around([project(site.lat, site.lon)]), sitesInsets(!!s.selection), 700);
    s.set({ mapFocus: undefined });
  }, [lookup, fit]);

  // Verdeckt das Detailfeld den Standort, rückt die Karte bei gleichem Maßstab zur Seite
  useEffect(() => {
    const el = ref.current!;
    const s = useStore.getState();
    const site = siteList(s.doc).find((x) => x.id === s.selection?.id);
    const m = site && el.querySelector(`[data-id="${site.id}"]`)?.getBoundingClientRect();
    if (!site || !located(site) || !m || el.clientWidth < 800 || m.right < el.clientWidth - 372) return;
    const i = sitesInsets(true);
    const p = project(site.lat, site.lon);
    const k = zoom.current;
    const [w, h] = [(el.clientWidth - i.l - i.r) / k, (el.clientHeight - i.t - i.b) / k];
    void fit({ x: p.x - w / 2, y: p.y - h / 2, w, h }, i, 420);
  }, [chosen?.id, fit, ref]);

  const enter = (s: Site & { lat: number; lon: number }) =>
    void fit({ ...around([project(s.lat, s.lon)]), w: 0.0002, h: 0.0002, x: project(s.lat, s.lon).x - 0.0001, y: project(s.lat, s.lon).y - 0.0001 }, { l: 0, r: 0, t: 0, b: 0 }, 900).then(() => openPlan(s.id));

  /** Nur der ausgewählte Standort lässt sich verschieben, damit beim Schwenken nichts verrutscht */
  const grab = (e: React.PointerEvent, s: Site & { lat: number; lon: number }) => {
    if (e.button === 2) return;
    e.stopPropagation();
    const pick = () => select({ type: 'site', id: s.id });
    if (chosen?.id !== s.id || locked()) return startPan(e, pick);
    const start = toWorld(e.clientX, e.clientY);
    const from = project(s.lat, s.lon);
    const tag = `geo-${e.timeStamp}`;
    let moved = false;
    drag(e, {
      move: (ev) => {
        if (multi.current) return;
        const p = toWorld(ev.clientX, ev.clientY);
        if (!moved && Math.hypot(p.x - start.x, p.y - start.y) * cam.k < 5) return;
        moved = true;
        changeSite(s.id, unproject({ x: from.x + p.x - start.x, y: from.y + p.y - start.y }), tag);
      },
      end: endGesture,
    });
  };

  const place = (e: React.PointerEvent, site: Site) => {
    const start = { x: e.clientX, y: e.clientY };
    let moved = false;
    drag(e, {
      move: (ev) => {
        if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 5) return;
        moved = true;
        setDropping({ site, x: ev.clientX, y: ev.clientY });
      },
      end: (ev, cancelled) => {
        setDropping(undefined);
        if (cancelled) return;
        if (!moved) return select({ type: 'site', id: site.id });
        const el = document.elementFromPoint(ev.clientX, ev.clientY);
        if (!el || !ref.current?.contains(el)) return say('Zieh den Standort auf eine Stelle der Karte.');
        changeSite(site.id, unproject(toWorld(ev.clientX, ev.clientY)));
        if (!locked()) select({ type: 'site', id: site.id });
      },
    });
  };

  return (
    <>
      <div className="absolute inset-0 bg-[#d9dedf] dark:bg-[#20262a]" />
      {size.w > 0 && <Tiles cam={cam} size={size} onState={setOnline} />}
      <svg ref={ref} className="scene absolute inset-0 size-full" role="group" aria-label="Standorte auf der Karte" style={{ cursor: 'grab' }} onPointerDown={(e) => e.button !== 2 && startPan(e, () => set({ selection: undefined }))}>
        {placed.map((s) => {
          // Aus der Nähe liegt der Grundriss in echter Größe auf der Karte
          const scale = centimetre(s.lat) * cam.k;
          const plan = sitePlan(doc, s.id);
          if (scale * bounds(plan).h < 14 || !plan.rooms.length) return null;
          const b = bounds(plan);
          const p = ground.get(s.id)!;
          return (
            <g key={s.id} data-footprint={s.name} transform={`translate(${p.x} ${p.y}) rotate(${s.turn ?? 0}) scale(${scale}) translate(${-(b.x + b.w / 2)} ${-(b.y + b.h / 2)})`} opacity=".93" onPointerDown={(e) => grab(e, s)} style={{ cursor: chosen?.id === s.id ? 'move' : 'pointer' }}>
              <rect x={b.x} y={b.y} width={b.w} height={b.h} fill="#000" opacity=".18" />
              <MiniPlan plan={plan} wall={Math.max(14, 1.5 / scale)} />
            </g>
          );
        })}
        {doc.tunnels.map((t) => {
          const [a, b] = [t.a, t.b].map((e) => at.get(tunnelEnd(doc, e)?.siteId ?? ''));
          if (!a || !b) return null;
          const len = Math.hypot(a.x - b.x, a.y - b.y);
          if (len < 40) return null;
          const path = arc(a, b, (bend.get(t.id) ?? 0) + (a.x < b.x ? -1 : 1) * Math.min(70, len * 0.1));
          const pick = () => select({ type: 'tunnel', id: t.id });
          return <TunnelShape key={t.id} tunnel={t} {...path} name={tunnelName(doc, t)} state={linkState(t, impact.tunnels)} selected={selection?.type === 'tunnel' && selection.id === t.id} mark={preview?.marks.get(t.id) && MARK[preview.marks.get(t.id)!]} onPick={(e) => ('pointerId' in e ? (e.stopPropagation(), startPan(e, pick)) : pick())} />;
        })}
        {placed.map((s) => {
          const p = at.get(s.id)!;
          const own = gatewaysOf(doc, s.id);
          const off = impact.cut.has(s.id);
          const w = Math.max(90, s.name.length * 8.2 + 28);
          const isSel = chosen?.id === s.id;
          const mark = preview?.marks.get(s.id);
          return (
            <g key={s.id} data-id={s.id} data-site={s.name} transform={`translate(${p.x} ${p.y})`} role="button" tabIndex={0} aria-label={`Standort ${s.name}`} style={{ cursor: isSel ? 'move' : 'pointer', outline: 'none' }} onPointerDown={(e) => grab(e, s)} onDoubleClick={() => enter(s)} onKeyDown={(e) => e.key === 'Enter' && select({ type: 'site', id: s.id })}>
              <circle r="23" fill={isSel ? 'var(--trace)' : off ? STATUS_COLOR.down : mark ? MARK[mark] : 'var(--panel)'} />
              <GatewayMark category={own[0] ? deviceType(own[0].typeId).category : 'router'} fill={off ? STATUS_COLOR.down : '#17191a'} />
              <g transform="translate(0 44)">
                <rect x={-w / 2} y="-16" width={w} height="28" rx="14" fill="var(--panel)" stroke={isSel ? 'var(--trace)' : conflicts.has(s.id) || off ? STATUS_COLOR.down : 'var(--line)'} strokeWidth="1.5" />
                <text y="3" fontSize="14" fontWeight="700" textAnchor="middle" fill="var(--ink)">
                  {s.name}
                </text>
              </g>
            </g>
          );
        })}
      </svg>
      {missing.length > 0 && (
        <section aria-label="Nicht auf der Karte" className="float absolute bottom-4 left-4 z-10 w-64 p-3 text-sm">
          <h2 className="font-semibold">Noch nicht auf der Karte</h2>
          <p className="mb-2 text-soft">Anklicken und Adresse suchen, oder an die richtige Stelle ziehen.</p>
          <div className="flex flex-wrap gap-1.5">
            {missing.map((s) => (
              <button key={s.id} type="button" onPointerDown={(e) => e.button === 0 && place(e, s)} onKeyDown={(e) => e.key === 'Enter' && select({ type: 'site', id: s.id })} className="touch-none rounded-lg bg-sunk px-3 py-1.5 font-medium hover:ring-2 hover:ring-ink">
                {s.name}
              </button>
            ))}
          </div>
        </section>
      )}
      {dropping && (
        <div className="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-1/2 rounded-full bg-trace px-3 py-1.5 text-sm font-semibold text-black" style={{ left: dropping.x, top: dropping.y }}>
          {dropping.site.name}
        </div>
      )}
      {!online && (
        <p role="status" className="float absolute top-32 left-4 z-10 max-w-xs px-4 py-2.5 text-sm">
          Die Karte lädt gerade nicht. Dafür braucht InfraDesk Internet. Das Schema geht auch ohne.
        </p>
      )}
      <ZoomBar onZoom={zoomBy} onFit={() => void fitAll()} shifted={!!selection} low />
      <p className={`absolute bottom-0 z-10 rounded-tl-md bg-panel/90 px-2 py-0.5 text-[13px] ${selection ? 'right-[372px] max-[799px]:right-0' : 'right-0'}`}>
        ©{' '}
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="underline underline-offset-2">
          OpenStreetMap
        </a>
        -Mitwirkende,{' '}
        <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noreferrer" className="underline underline-offset-2">
          Kartenfehler melden
        </a>
      </p>
    </>
  );
}
