import { memo } from 'react';
import { STATUS_LABEL, TUNNEL_LABEL, type Category, type Doc, type LinkStatus, type Pt, type Tunnel } from '@infradesk/model';
import { bounds } from '../plan/geometry';

export const STATUS_COLOR: Record<LinkStatus, string> = { up: '#14a05a', down: '#d92c3f', planned: '#7d8789' };

/** Bogen zwischen zwei Punkten. `bend` ist der Abstand der Mitte von der geraden Linie. */
export function arc(a: Pt, b: Pt, bend: number) {
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const c = { x: (a.x + b.x) / 2 - ((b.y - a.y) / len) * bend * 2, y: (a.y + b.y) / 2 + ((b.x - a.x) / len) * bend * 2 };
  return { d: `M${a.x} ${a.y}Q${c.x} ${c.y} ${b.x} ${b.y}`, mid: { x: (a.x + b.x) / 4 + c.x / 2, y: (a.y + b.y) / 4 + c.y / 2 } };
}

/** Farbe und Zustand eines Tunnels, auch wenn gerade ein Ausfall durchgespielt wird */
export const linkState = (t: { id: string; status: LinkStatus }, lost: Set<string>): LinkStatus => (lost.has(t.id) ? 'down' : t.status);

/** Tunnel als Röhre, in der Daten fließen. `k` hält die Strichstärke beim Zoomen gleich. */
export function TunnelShape({ tunnel, state, d, mid, name, selected, mark, k = 1, onPick }: {
  tunnel: Tunnel;
  state: LinkStatus;
  d: string;
  mid: Pt;
  name: string;
  selected: boolean;
  mark?: string;
  k?: number;
  onPick: (e: React.PointerEvent | React.KeyboardEvent) => void;
}) {
  const color = STATUS_COLOR[state];
  const label = `${TUNNEL_LABEL[tunnel.type]}${state === 'up' ? '' : `, ${STATUS_LABEL[state]}`}`;
  const w = label.length * 7.4 + 44;
  return (
    <g data-tunnel={tunnel.id} data-state={state} role="button" tabIndex={0} aria-label={`Tunnel ${name}, ${label}`} style={{ cursor: 'pointer', outline: 'none' }} onPointerDown={onPick} onKeyDown={(e) => e.key === 'Enter' && onPick(e)}>
      <g fill="none" strokeLinecap="round">
        {(selected || mark) && <path d={d} stroke={mark ?? 'var(--trace)'} strokeWidth={24 / k} strokeOpacity=".9" />}
        <path d={d} stroke="var(--panel)" strokeWidth={19 / k} />
        <path d={d} stroke={color} strokeWidth={16 / k} strokeOpacity=".28" />
        {state === 'up' ? (
          <>
            <path d={d} stroke={color} strokeWidth={5 / k} />
            <path d={d} stroke="#fff" strokeWidth={2 / k} strokeDasharray={`${5 / k} ${19 / k}`} className="flow" style={{ '--flow': `${-24 / k}px` } as React.CSSProperties} />
          </>
        ) : (
          <path d={d} stroke={color} strokeWidth={4 / k} strokeDasharray={`${9 / k} ${10 / k}`} />
        )}
      </g>
      <g transform={`translate(${mid.x} ${mid.y}) scale(${1 / k})`}>
        <rect x={-w / 2} y="-15" width={w} height="30" rx="15" fill="var(--panel)" stroke={color} strokeWidth="2" />
        <g transform={`translate(${-w / 2 + 18} 0)`} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round">
          <rect x="-5.5" y="-1.5" width="11" height="8.5" rx="1.5" fill={color} />
          <path d={state === 'down' ? 'M-3.5 -1.5V-4a3.5 3.5 0 0 1 6.6 -1.6' : 'M-3.5 -1.5V-4a3.5 3.5 0 0 1 7 0V-1.5'} />
        </g>
        <text x="10" y="4.6" fontSize="13" fontWeight="600" textAnchor="middle" fill="var(--ink)">
          {label}
        </text>
      </g>
    </g>
  );
}

/** Kleines rundes Zeichen für Router oder Firewall */
export function GatewayMark({ category, r = 18, fill }: { category: Category; r?: number; fill?: string }) {
  return (
    <>
      <circle r={r} fill={fill ?? 'var(--ink)'} stroke="var(--panel)" strokeWidth="3" />
      {category === 'firewall' ? (
        <path d="M0 -9L7.5 -6V0C7.5 5 4 7.6 0 9.4C-4 7.6 -7.5 5 -7.5 0V-6ZM-7.5 -1.2H7.5M0 -9V9" fill="none" stroke={fill ? '#fff' : 'var(--panel)'} strokeWidth="1.8" strokeLinejoin="round" transform={`scale(${r / 18})`} />
      ) : (
        <path d="M-8 -3.4H7M3.6 -7L7.4 -3.4L3.6 .2M8 3.8H-7M-3.6 .4L-7.4 3.8L-3.6 7.4" fill="none" stroke={fill ? '#fff' : 'var(--panel)'} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" transform={`scale(${r / 18})`} />
      )}
    </>
  );
}

/** Grundriss ohne Einzelheiten, in Zentimetern */
export const MiniPlan = memo(function MiniPlan({ plan, wall = 14 }: { plan: Doc; wall?: number }) {
  return (
    <g pointerEvents="none">
      {plan.rooms.map((r) => (
        <rect key={r.id} x={r.x} y={r.y} width={r.w} height={r.h} fill={`var(--${r.floor === 'oak' ? 'oak-a' : r.floor})`} stroke="var(--wall)" strokeWidth={wall} />
      ))}
      {plan.items.filter((i) => !['outlet', 'ap', 'plant'].includes(i.kind)).map((i) => (
        <rect key={i.id} x={-i.w / 2} y={-i.h / 2} width={i.w} height={i.h} rx="6" transform={`translate(${i.x} ${i.y}) rotate(${i.rot})`} fill={i.rack ? '#24292b' : i.kind === 'gateway' ? 'var(--trace)' : 'var(--wood)'} stroke="var(--wood-edge)" strokeWidth="3" />
      ))}
    </g>
  );
});

/** Passt den Grundriss in ein Feld ein. undefined, wenn es noch keinen gibt. */
export function fitPlan(plan: Doc, w: number, h: number) {
  if (!plan.rooms.length) return undefined;
  const b = bounds(plan);
  const s = Math.min(w / b.w, h / b.h);
  return `translate(${w / 2} ${h / 2}) scale(${s}) translate(${-(b.x + b.w / 2)} ${-(b.y + b.h / 2)})`;
}
