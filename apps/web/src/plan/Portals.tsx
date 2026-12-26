import { useMemo } from 'react';
import { sitePlan, TUNNEL_LABEL, STATUS_LABEL, otherEnd, siteById, tunnelEnd, tunnelsAt, type Doc, type LinkStatus, type SiteImpact } from '@infradesk/model';
import { useStore } from '../model/store';
import { openPlan } from '../sites/actions';
import { STATUS_COLOR, linkState } from '../sites/shapes';
import { bounds, rounded } from './geometry';

const W = 300;
const H = 66;
const GAP = 24;
const LANE = 16;
/** Abstand zwischen Gebäude und Schildern, je Leitung eine Spur */
const rise = (n: number) => 50 + n * LANE;

interface Portal {
  id: string;
  title: string;
  info: string;
  state: LinkStatus;
  /** Gerät im Plan, von dem die Leitung nach außen geht */
  itemId?: string;
  open: () => void;
  tunnel: boolean;
}

/** `doc` ist der ganze Plan, denn die Gegenseite steht an einem anderen Standort. */
function portals(doc: Doc, siteId: string, impact?: SiteImpact, failed?: string): Portal[] {
  const item = (deviceId?: string) => doc.devices.find((d) => d.id === deviceId)?.itemId;
  return [
    ...doc.uplinks.filter((u) => u.siteId === siteId).map((u): Portal => ({
      id: u.id, title: u.name, info: 'Internet', state: linkState(u, new Set(failed && (failed === u.id || failed === u.deviceId) ? [u.id] : [])), itemId: item(u.deviceId), tunnel: false,
      open: () => useStore.getState().select({ type: 'uplink', id: u.id }),
    })),
    ...tunnelsAt(doc, siteId).map((t): Portal => {
      const far = otherEnd(doc, t, siteId)!;
      const own = tunnelEnd(doc, t.a)?.siteId === siteId ? t.a : t.b;
      const state = linkState(t, impact?.tunnels ?? new Set());
      return { id: t.id, title: siteById(doc, far.siteId)?.name ?? '', info: `${TUNNEL_LABEL[t.type]}${state === 'up' ? '' : `, ${STATUS_LABEL[state]}`}`, state, itemId: item(own), tunnel: true, open: () => openPlan(far.siteId) };
    }),
  ];
}

/** Platz über dem Gebäude, den die Verbindungen nach außen brauchen */
export function withPortals(doc: Doc, siteId: string, show: boolean) {
  const b = bounds(sitePlan(doc, siteId));
  const n = show ? portals(doc, siteId).length : 0;
  if (!n) return b;
  const w = n * (W + GAP);
  const x = Math.min(b.x, b.x + b.w / 2 - w / 2);
  return { x, y: b.y - rise(n) - H - 10, w: Math.max(b.w, w), h: b.h + rise(n) + H + 10 };
}

/** Tunnel und Internet im Raumplan: Sie steigen von der Firewall auf und enden über dem Gebäude. */
export function Portals({ full, doc, siteId, impact, failed, dim, startPan }: { full: Doc; doc: Doc; siteId: string; impact?: SiteImpact; failed?: string; dim: boolean; startPan: (e: React.PointerEvent, onClick: () => void) => void }) {
  const list = useMemo(() => portals(full, siteId, impact, failed), [full, siteId, impact, failed]);
  const b = bounds(doc);
  const left = b.x + b.w / 2 - (list.length * (W + GAP) - GAP) / 2;
  const y = b.y - rise(list.length) - H;
  return (
    <g opacity={dim ? 0.35 : 1}>
      {list.map((p, i) => {
        const x = left + i * (W + GAP);
        const from = doc.items.find((it) => it.id === p.itemId);
        const off = from ? (i - (list.length - 1) / 2) * 9 : 0;
        // Fast senkrechte Leitungen laufen ganz gerade
        const mid = x + W / 2;
        const c = from && Math.abs(from.x + off - mid) < 40 ? from.x + off : mid;
        const color = STATUS_COLOR[p.state];
        const top = y + H;
        // Gerade durchs Haus, darüber in eigenen Spuren zur Seite, damit sich nichts kreuzt
        const lane = from && c > from.x + off ? list.length - 1 - i : i;
        const turn = b.y - 6 - lane * LANE;
        const d = from && rounded([{ x: from.x + off, y: from.y }, { x: from.x + off, y: turn }, { x: c, y: turn }, { x: c, y: top }], 18);
        return (
          <g key={p.id} data-portal={p.title} data-state={p.state}>
            {d && (
              <g fill="none" pointerEvents="none" strokeLinecap="round">
                <path d={d} stroke="var(--panel)" strokeWidth="13" strokeOpacity=".7" />
                <path d={d} stroke={color} strokeWidth="11" strokeOpacity=".25" />
                <path d={d} stroke={color} strokeWidth="4" strokeDasharray={p.state === 'up' ? undefined : '10 11'} />
                {p.state === 'up' && <path d={d} stroke="#fff" strokeWidth="1.8" strokeDasharray="5 19" className="flow" />}
              </g>
            )}
            <g transform={`translate(${x} ${y})`} role="button" tabIndex={0} aria-label={p.tunnel ? `Zum Standort ${p.title}` : `Internetleitung ${p.title}`} style={{ cursor: 'pointer', outline: 'none' }} className="group" onKeyDown={(e) => e.key === 'Enter' && p.open()}
              onPointerDown={(e) => {
                if (e.button === 2) return;
                e.stopPropagation();
                startPan(e, p.open);
              }}
            >
              <rect width={W} height={H} rx="18" fill="var(--panel)" stroke={color} strokeWidth="4" />
              <rect x="-6" y="-6" width={W + 12} height={H + 12} rx="22" fill="none" stroke="var(--trace)" strokeWidth="4" className="opacity-0 transition-opacity group-hover:opacity-100" />
              <g transform={`translate(34 ${H / 2})`} fill="none" stroke={color} strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round">
                {p.tunnel ? <path d="M-13 14V-8L0 -15L13 -8V14ZM-4 14V4H4V14" /> : <path d="M0 -14A14 14 0 1 0 .01 -14M-14 0H14M0 -14C8 -6 8 6 0 14C-8 6 -8 -6 0 -14" />}
              </g>
              <text x="62" y="29" fontSize="22" fontWeight="700" fill="var(--ink)">
                {p.title.length > 19 ? `${p.title.slice(0, 18)}…` : p.title}
              </text>
              <text x="62" y="52" fontSize="18" fill="var(--soft)">
                {p.info}
              </text>
            </g>
          </g>
        );
      })}
    </g>
  );
}
