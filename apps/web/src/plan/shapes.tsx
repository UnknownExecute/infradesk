import { memo } from 'react';
import type { FloorKind, Item, Opening, Person, Room } from '@infradesk/model';

export const WALL = 12;

export function Patterns() {
  return (
    <defs>
      <pattern id="oak" width="120" height="36" patternUnits="userSpaceOnUse">
        <rect width="120" height="36" fill="var(--oak-a)" />
        <rect y="12" width="120" height="12" fill="var(--oak-b)" />
        <path
          d="M0 .5H120M0 12.5H120M0 24.5H120M40 0V12M95 12V24M15 24V36"
          stroke="var(--oak-line)"
          strokeWidth=".8"
        />
      </pattern>
      <pattern id="carpet" width="8" height="8" patternUnits="userSpaceOnUse">
        <rect width="8" height="8" fill="var(--carpet)" />
        <circle cx="2" cy="2" r=".8" fill="var(--carpet-dot)" />
        <circle cx="6" cy="6" r=".8" fill="var(--carpet-dot)" />
      </pattern>
      <pattern id="tile" width="40" height="40" patternUnits="userSpaceOnUse">
        <rect width="40" height="40" fill="var(--tile)" />
        <path d="M0 0H40M0 0V40" stroke="var(--tile-line)" strokeWidth="1.6" />
      </pattern>
      <pattern id="concrete" width="200" height="200" patternUnits="userSpaceOnUse">
        <rect width="200" height="200" fill="var(--concrete)" />
      </pattern>
    </defs>
  );
}

export const FLOORS: { id: FloorKind; name: string }[] = [
  { id: 'oak', name: 'Holz' },
  { id: 'carpet', name: 'Teppich' },
  { id: 'tile', name: 'Fliesen' },
  { id: 'concrete', name: 'Estrich' },
];

export const RoomFloor = memo(function RoomFloor({ room }: { room: Room }) {
  return (
    <rect x={room.x} y={room.y} width={room.w} height={room.h} fill={`url(#${room.floor})`} />
  );
});

/** Schatten der Nordwest-Wände auf dem Boden, gibt dem Plan Tiefe */
export const RoomShade = memo(function RoomShade({ room }: { room: Room }) {
  const { x, y, w, h } = room;
  const s = WALL / 2;
  const d = 12;
  return (
    <path
      d={`M${x + s} ${y + s}H${x + w - s}V${y + s + d}H${x + s + d}V${y + h - s}H${x + s}Z`}
      fill="#000"
      opacity=".1"
      pointerEvents="none"
    />
  );
});

export const OpeningShape = memo(function OpeningShape({
  o,
  selected,
}: {
  o: Opening;
  selected: boolean;
}) {
  const half = o.len / 2;
  const turn = o.dir === 'v' ? 90 : 0;
  const hinge = o.flip & 1 ? 1 : -1;
  const side = o.flip & 2 ? 1 : -1;
  return (
    <g transform={`translate(${o.x} ${o.y}) rotate(${turn})`}>
      {o.kind === 'window' ? (
        <>
          <rect x={-half} y={-WALL / 2} width={o.len} height={WALL} fill="var(--panel)" />
          <rect x={-half} y={-2.5} width={o.len} height={5} fill="var(--window)" />
          <path
            d={`M${-half} ${-WALL / 2}V${WALL / 2}M${half} ${-WALL / 2}V${WALL / 2}M0 -2.5V2.5`}
            stroke="var(--wall)"
            strokeWidth="1.6"
          />
        </>
      ) : (
        <>
          <rect x={-half} y={-WALL / 2 - 0.5} width={o.len} height={WALL + 1} fill="var(--concrete)" />
          <path
            d={`M${-hinge * half} 0A${o.len} ${o.len} 0 0 ${hinge * side > 0 ? 0 : 1} ${hinge * half} ${side * o.len}`}
            fill="none"
            stroke="var(--wire)"
            strokeWidth="1"
            strokeDasharray="5 4"
          />
          <rect
            x={hinge * half - 2.5}
            y={side > 0 ? 0 : -o.len}
            width="5"
            height={o.len}
            fill="var(--wood)"
            stroke="var(--wall)"
            strokeWidth="1.2"
          />
        </>
      )}
      <rect
        x={-half}
        y={-14}
        width={o.len}
        height={28}
        fill="transparent"
        stroke={selected ? 'var(--trace)' : 'none'}
        strokeWidth="3"
        rx="3"
      />
    </g>
  );
});

const Leaf = ({ a }: { a: number }) => (
  <ellipse cx="0" cy="-13" rx="6" ry="13" transform={`rotate(${a})`} />
);

/** Zeichnet ein Möbel in lokalen Koordinaten, Mitte = 0/0. */
export const ItemShape = memo(function ItemShape({
  item,
  person,
  offline,
}: {
  item: Item;
  person?: Person;
  offline?: boolean;
}) {
  const { w, h } = item;
  const X = -w / 2;
  const Y = -h / 2;
  switch (item.kind) {
    case 'desk':
      return (
        <>
          <g transform={`translate(0 ${h / 2 + 26})`}>
            <rect x="-24" y="-20" width="48" height="42" rx="15" fill="#000" opacity=".12" transform="translate(3 4)" />
            <rect x="-24" y="-20" width="48" height="42" rx="15" fill="var(--chair)" />
            <rect x="-26" y="12" width="52" height="11" rx="5.5" fill="var(--chair)" stroke="var(--panel)" strokeOpacity=".35" />
          </g>
          <rect x={X + 4} y={Y + 5} width={w} height={h} rx="4" fill="#000" opacity=".14" />
          <rect x={X} y={Y} width={w} height={h} rx="4" fill="var(--wood)" stroke="var(--wood-edge)" strokeWidth="1.2" />
          <rect x="-36" y={Y + 12} width="72" height="7" rx="2" fill="#1f2426" />
          <rect x="-34" y={Y + 19} width="68" height="2.4" fill={offline ? '#c21d2e' : '#79c4e8'} />
          <rect x="-7" y={Y + 5} width="14" height="8" rx="1" fill="#50585b" />
          <rect x="-24" y={Y + 42} width="42" height="14" rx="2.5" fill="#d3d6d6" stroke="#9ba1a2" strokeWidth=".8" />
          <rect x="24" y={Y + 43} width="8" height="12" rx="4" fill="#d3d6d6" stroke="#9ba1a2" strokeWidth=".8" />
          <rect x={X + 10} y={Y + 14} width="22" height="30" rx="1.5" fill="#fff" stroke="#c4c7c7" strokeWidth=".8" transform={`rotate(-8 ${X + 20} ${Y + 30})`} />
          <title>{person ? person.name : item.name}</title>
        </>
      );
    case 'outlet':
      return (
        <>
          <rect x={X - 2} y={Y - 1} width={w + 4} height={h + 2} rx="2.5" fill="#fff" stroke="#24282a" strokeWidth="1.6" />
          <rect x={X + 2} y="-2.5" width={w / 2 - 3} height="5" fill={offline ? '#c21d2e' : '#24282a'} />
          <rect x="1" y="-2.5" width={w / 2 - 3} height="5" fill={offline ? '#c21d2e' : '#24282a'} />
        </>
      );
    case 'ap':
      return (
        <>
          <circle r={w / 2 + 1} fill="#000" opacity=".15" cx="1.5" cy="2" />
          <circle r={w / 2} fill="#fff" stroke="#24282a" strokeWidth="1.4" />
          <path d="M-6 1a8.5 8.5 0 0 1 12 0M-3.4 4a4.8 4.8 0 0 1 6.8 0" fill="none" stroke={offline ? '#c21d2e' : '#14794a'} strokeWidth="1.8" strokeLinecap="round" />
        </>
      );
    case 'printer':
      return (
        <>
          <rect x={X + 3} y={Y + 4} width={w} height={h} rx="5" fill="#000" opacity=".15" />
          <rect x={X} y={Y} width={w} height={h} rx="5" fill="#eceeee" stroke="#7d8587" strokeWidth="1.2" />
          <rect x={X + 8} y={Y + 8} width={w - 16} height={h * 0.45} rx="2" fill="#4d5659" />
          <rect x={X + 12} y={h / 2 - 16} width={w - 24} height="22" fill="#fff" stroke="#a5abac" strokeWidth=".8" />
          <rect x={w / 2 - 20} y={h / 2 - 24} width="12" height="5" rx="1" fill={offline ? '#c21d2e' : '#2f7de1'} />
        </>
      );
    case 'rack': {
      const server = item.rack?.purpose === 'server';
      return (
        <>
          <rect x={X + 5} y={Y + 6} width={w} height={h} rx="3" fill="#000" opacity=".22" />
          <rect x={X} y={Y} width={w} height={h} rx="3" fill="#24292b" stroke="#0e1011" strokeWidth="1.5" />
          <rect x={X + 7} y={Y + 7} width={w - 14} height={h - 22} rx="2" fill="#30373a" />
          {(server ? [-18, 18] : [0]).map((x) => (
            <g key={x} transform={`translate(${x} ${-6})`} stroke="#5d686c" fill="none" strokeWidth="1.3">
              <circle r="14" />
              <circle r="8.5" />
              <circle r="3" fill="#5d686c" />
              <path d="M-14 0H14M0 -14V14" />
            </g>
          ))}
          <rect x={X + 4} y={h / 2 - 9} width={w - 8} height="6" rx="1" fill="#9fdcf2" opacity=".55" />
          <circle cx={w / 2 - 9} cy={h / 2 - 6} r="1.8" fill={offline ? '#ff5563' : '#4be08e'} />
        </>
      );
    }
    case 'table':
      return (
        <>
          {[-1, 0, 1].filter((i) => w > 180 || i !== 0).flatMap((i) =>
            [-1, 1].map((s) => (
              <rect key={`${i}${s}`} x={i * w * 0.31 - 18} y={s * (h / 2 + 10) - 16} width="36" height="32" rx="11" fill="var(--chair)" />
            )),
          )}
          <rect x={X + 4} y={Y + 5} width={w} height={h} rx="16" fill="#000" opacity=".14" />
          <rect x={X} y={Y} width={w} height={h} rx="16" fill="var(--wood)" stroke="var(--wood-edge)" strokeWidth="1.2" />
        </>
      );
    case 'sofa':
      return (
        <>
          <rect x={X + 4} y={Y + 5} width={w} height={h} rx="12" fill="#000" opacity=".14" />
          <rect x={X} y={Y} width={w} height={h} rx="12" fill="var(--fabric)" />
          <path d={`M${X + 14} ${h / 2}V${Y + 20}H${w / 2 - 14}V${h / 2}M0 ${Y + 20}V${h / 2}`} fill="none" stroke="#000" strokeOpacity=".28" strokeWidth="1.6" />
        </>
      );
    case 'plant':
      return (
        <>
          <circle r={w / 2 - 6} fill="#000" opacity=".14" cx="4" cy="5" />
          <circle r="13" fill="#b86b4b" />
          <g fill="#2f7d4f" stroke="#1f5a38" strokeWidth=".7">
            {[0, 51, 103, 154, 206, 257, 309].map((a) => (
              <Leaf key={a} a={a} />
            ))}
          </g>
        </>
      );
    case 'cabinet':
      return (
        <>
          <rect x={X + 3} y={Y + 4} width={w} height={h} rx="2" fill="#000" opacity=".14" />
          <rect x={X} y={Y} width={w} height={h} rx="2" fill="var(--wood)" stroke="var(--wood-edge)" strokeWidth="1.2" />
          <path d={`M${X} ${h / 2 - 7}H${w / 2}M0 ${h / 2 - 7}V${h / 2}`} stroke="var(--wood-edge)" strokeWidth="1.2" />
        </>
      );
    case 'kitchen':
      return (
        <>
          <rect x={X} y={Y} width={w} height={h} rx="2" fill="var(--wood)" stroke="var(--wood-edge)" strokeWidth="1.2" />
          <rect x={X + 30} y={Y + 12} width="52" height={h - 24} rx="6" fill="#aeb6b8" stroke="#7d8587" />
          <circle cx={X + 56} cy="0" r="3" fill="#59646a" />
          <rect x={w / 2 - 90} y={Y + 8} width="60" height={h - 16} rx="3" fill="#24282a" />
          {[-75, -45].flatMap((x) => [-9, 9].map((y) => <circle key={`${x}${y}`} cx={w / 2 + x} cy={y} r="6.5" fill="none" stroke="#7d8587" />))}
        </>
      );
    case 'gateway':
      return (
        <>
          <rect x={X + 2} y={Y + 3} width={w} height={h} rx="5" fill="#000" opacity=".2" />
          <rect x={X} y={Y} width={w} height={h} rx="5" fill="#24292b" stroke="#0e1011" strokeWidth="1.2" />
          <path d="M0 -9L7.5 -6V0C7.5 5 4 7.6 0 9.4C-4 7.6 -7.5 5 -7.5 0V-6Z" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinejoin="round" />
          <circle cx={w / 2 - 6} cy={h / 2 - 6} r="1.8" fill={offline ? '#ff5563' : '#4be08e'} />
        </>
      );
    case 'tv':
      return (
        <>
          <rect x={X} y={Y} width={w} height={h} rx="2" fill="#17191a" />
          <rect x={X + 3} y={h / 2 - 2.5} width={w - 6} height="2.5" fill={offline ? '#c21d2e' : '#79c4e8'} />
        </>
      );
  }
});

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((p) => p[0] ?? '')
    .slice(0, 2)
    .join('')
    .toUpperCase();
