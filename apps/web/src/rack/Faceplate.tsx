import { memo } from 'react';
import { deviceType, EAR, RACK_W, UNIT } from '@infradesk/model';
import type { DeviceType, PortDef } from '@infradesk/model';

export interface PortState {
  color?: string;
  vlan?: string;
  traced?: boolean;
  selected?: boolean;
  dead?: boolean;
  /** Während des Ziehens: passt / passt nicht */
  target?: 'yes' | 'no';
}

const W = RACK_W;

export function FaceDefs() {
  return (
    <defs>
      <linearGradient id="f-dark" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#444b4f" />
        <stop offset=".12" stopColor="#30363a" />
        <stop offset="1" stopColor="#24292c" />
      </linearGradient>
      <linearGradient id="f-black" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#34393b" />
        <stop offset=".1" stopColor="#1f2224" />
        <stop offset="1" stopColor="#17191b" />
      </linearGradient>
      <linearGradient id="f-steel" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#d9dddd" />
        <stop offset=".5" stopColor="#bcc2c3" />
        <stop offset="1" stopColor="#9ea6a8" />
      </linearGradient>
      <linearGradient id="f-bay" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#4d565a" />
        <stop offset="1" stopColor="#343b3e" />
      </linearGradient>
      <pattern id="f-vent" width="5" height="5" patternUnits="userSpaceOnUse">
        <circle cx="1.5" cy="1.5" r="1.1" fill="#0b0d0e" />
        <circle cx="4" cy="4" r="1.1" fill="#0b0d0e" />
      </pattern>
    </defs>
  );
}

const Label = ({ x, y, children, size = 5, fill = '#e8ebeb', bold, end }: { x: number; y: number; children: string; size?: number; fill?: string; bold?: boolean; end?: boolean }) => (
  <text x={x} y={y} fontSize={size} fill={fill} fontWeight={bold ? 700 : 500} textAnchor={end ? 'end' : undefined}>
    {children}
  </text>
);

const Bay = ({ x, y, w, h, led = '#4be08e' }: { x: number; y: number; w: number; h: number; led?: string }) => (
  <g>
    <rect x={x} y={y} width={w} height={h} rx="1.4" fill="url(#f-bay)" stroke="#0f1213" strokeWidth=".8" />
    <rect x={x + 3} y={y + 3} width={Math.max(3, w * 0.16)} height={h - 6} rx="1" fill="#1a1e20" />
    <rect x={x + w * 0.28} y={y + h * 0.28} width={w * 0.56} height={h * 0.44} fill="url(#f-vent)" />
    <circle cx={x + w - 4} cy={y + 4} r="1.3" fill={led} className="led" style={{ animationDelay: `${((x * 7 + y * 3) % 26) / -10}s` }} />
  </g>
);

function Front({ type, name }: { type: DeviceType; name: string }) {
  const H = type.units * UNIT;
  const tp = type.vendor === 'TP-Link';
  switch (type.category) {
    case 'switch':
    case 'router':
    case 'firewall':
    case 'controller':
      return (
        <>
          <Label x={28} y={14} size={7.5} bold>
            {tp ? 'tp-link' : type.vendor}
          </Label>
          <Label x={28} y={23} size={5.6} fill="#b9c1c3">
            {type.model}
          </Label>
          <circle cx="31" cy="33" r="1.7" fill="#4be08e" />
          <Label x={35} y={35} size={4.6} fill="#b9c1c3">
            PWR
          </Label>
          <circle cx="56" cy="33" r="1.7" fill="#4be08e" className="led" />
          <Label x={60} y={35} size={4.6} fill="#b9c1c3">
            SYS
          </Label>
          <rect x="92" y="9" width="36" height="26" fill="url(#f-vent)" opacity=".8" />
          {type.category === 'controller' && <rect x="296" y="23" width="13" height="6" rx="1" fill="#0b0d0e" stroke="#8b9598" strokeWidth=".8" />}
        </>
      );
    case 'patch':
      return (
        <>
          <rect x="24" y="6" width={W - 48} height="7" rx="1" fill="#f4f5f4" />
          <Label x={28} y={11.6} size={5} fill="#17191a" bold>
            {name}
          </Label>
        </>
      );
    case 'server':
      return (
        <>
          <rect x="20" y="3" width={W - 40} height={H - 6} rx="2" fill="url(#f-black)" />
          {type.units === 1
            ? [0, 1, 2, 3].map((i) => <Bay key={i} x={92 + i * 78} y={8} w={74} h={H - 16} />)
            : Array.from({ length: 12 }, (_, i) => <Bay key={i} x={64 + (i % 4) * 92} y={8 + Math.floor(i / 4) * 24.6} w={88} h={22.6} />)}
          <circle cx="42" cy="15" r="5" fill="#2c3336" stroke="#4be08e" strokeWidth="1.2" />
          <Label x={28} y={H - 9} size={5.6}>
            {name}
          </Label>
        </>
      );
    case 'nas':
      return (
        <>
          <rect x="20" y="3" width={W - 40} height={H - 6} rx="2" fill="url(#f-black)" />
          {Array.from({ length: 8 }, (_, i) => (
            <Bay key={i} x={86 + (i % 4) * 92} y={8 + Math.floor(i / 4) * 37} w={88} h={35} />
          ))}
          <circle cx="42" cy="17" r="5" fill="#2c3336" stroke="#5fb8ee" strokeWidth="1.2" />
          <Label x={28} y={H - 9} size={5.6}>
            {name}
          </Label>
        </>
      );
    case 'ups':
      return (
        <>
          <rect x="196" y="16" width="90" height="46" rx="4" fill="#0c1a22" stroke="#59646a" />
          <Label x={206} y={33} size={10} fill="#8fd8f4" bold>
            230 V
          </Label>
          {[0, 1, 2, 3, 4].map((i) => (
            <rect key={i} x={206 + i * 14} y="42" width="11" height="10" rx="1" fill={i < 4 ? '#8fd8f4' : '#29424f'} />
          ))}
          <circle cx="306" cy="39" r="8" fill="#2b3134" stroke="#6c777b" strokeWidth="1.4" />
          <rect x="30" y="14" width="146" height={H - 28} fill="url(#f-vent)" />
          <rect x="326" y="14" width="126" height={H - 28} fill="url(#f-vent)" />
          <Label x={196} y={H - 12} size={5.6}>
            {name}
          </Label>
        </>
      );
    case 'pdu':
      return (
        <>
          {Array.from({ length: 8 }, (_, i) => (
            <g key={i} transform={`translate(${70 + i * 47} ${UNIT / 2})`}>
              <circle r="16" fill="#101314" stroke="#5b666a" strokeWidth="1.2" />
              <circle r="12" fill="#1c2022" />
              <circle cx="-5.5" r="2" fill="#000" />
              <circle cx="5.5" r="2" fill="#000" />
              <path d="M-2 -12H2M-2 12H2" stroke="#b9c1c3" strokeWidth="2" />
            </g>
          ))}
          <rect x="26" y="14" width="13" height="17" rx="2" fill="#c21d2e" />
        </>
      );
    case 'cable-guide':
      return (
        <>
          {[0, 1, 2, 3, 4].map((i) => (
            <g key={i}>
              <rect x={48 + i * 88} y="7" width="34" height="30" rx="8" fill="none" stroke="#0a0b0c" strokeWidth="6" />
              <rect x={48 + i * 88} y="7" width="34" height="30" rx="8" fill="none" stroke="#50595c" strokeWidth="2.6" />
            </g>
          ))}
        </>
      );
    default:
      return null;
  }
}

function Rear({ type, name }: { type: DeviceType; name: string }) {
  const H = type.units * UNIT;
  const cat = type.category;
  if (cat === 'patch')
    return (
      <Label x={W - 24} y={11.5} size={5} fill="#b9c1c3" end>
        {`${name}, hinten`}
      </Label>
    );
  if (cat === 'blank' || cat === 'cable-guide' || cat === 'pdu') return null;
  const big = type.units > 1;
  return (
    <>
      <g transform={`translate(28 ${H - 34})`}>
        <rect width="34" height="24" rx="2" fill="#0d0f10" stroke="#6c777b" />
        <path d="M9 9h16M9 15h4M21 15h4" stroke="#8b9598" strokeWidth="2" />
      </g>
      {big &&
        [310, 372, 434].map((x) => (
          <g key={x} transform={`translate(${x - 4} 40)`} fill="none" stroke="#6c777b">
            <circle r="24" fill="#0d0f10" />
            <circle r="16" />
            <circle r="8" />
            <path d="M-24 0H24M0 -24V24" />
          </g>
        ))}
      {!big && <rect x="260" y="9" width="196" height="26" fill="url(#f-vent)" />}
      <Label x={76} y={H - 12} size={5.6} fill="#d6dbdc">
        {name}
      </Label>
    </>
  );
}

const PW = 11.6;
const PH = 10.4;

export const Port = memo(function Port({ def, state }: { def: PortDef; state?: PortState }) {
  const { x, y, kind } = def;
  const s = state ?? {};
  const w = kind === 'sfp' ? 14.4 : PW;
  const h = kind === 'sfp' ? 9 : PH;
  const upper = def.side === 'front' && kind === 'rj45' && y < 20;
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect x={-w / 2} y={-h / 2} width={w} height={h} rx="1" fill="#0a0c0d" stroke={kind === 'keystone' ? '#5b666a' : '#a7b0b3'} strokeWidth=".9" />
      {kind !== 'sfp' && !s.color && (
        <path d={upper ? 'M-2.4 -5.2V-3h4.8V-5.2' : 'M-2.4 5.2V3h4.8V5.2'} fill="none" stroke="#5b666a" strokeWidth=".7" />
      )}
      {s.color && (
        <>
          <rect x={-w / 2 + 1.5} y={-h / 2 + 1.3} width={w - 3} height={h - 2.6} rx=".9" fill={s.color} />
          <rect x="-1.7" y={-h / 2 + 1.3} width="3.4" height={h - 2.6} fill="#000" opacity=".22" />
        </>
      )}
      {kind !== 'keystone' && s.color && (
        <rect x={-w / 2} y={upper ? -h / 2 - 2.8 : h / 2 + 1.2} width="3" height="1.6" rx=".5" fill={s.dead ? '#ff5563' : '#4be08e'} className={s.dead ? undefined : 'led'} style={{ animationDelay: `${((x * 13) % 26) / -10}s` }} />
      )}
      {s.vlan && <rect x={-w / 2 - 1} y={-h / 2 - 1} width={w + 2} height={h + 2} rx="1.6" fill="none" stroke={s.vlan} strokeWidth="1.8" />}
      {(s.traced || s.selected || s.target) && (
        <rect
          x={-w / 2 - 1.8}
          y={-h / 2 - 1.8}
          width={w + 3.6}
          height={h + 3.6}
          rx="2.2"
          fill="none"
          stroke={s.target === 'yes' ? '#4be08e' : s.target === 'no' ? '#ff5563' : 'var(--trace)'}
          strokeWidth={s.selected || s.target ? 2.2 : 1.5}
        />
      )}
      {(kind === 'keystone' || def.side === 'rear' || y > 20 || upper) && (
        <text y={upper ? -h / 2 - 1.4 : h / 2 + 5.2} x={kind === 'keystone' || def.side === 'rear' ? 0 : 1.6} fontSize="4.3" textAnchor="middle" fill="#cfd5d6" fontWeight="600">
          {def.side === 'rear' && kind === 'keystone' ? def.key.slice(1) : def.key === 'mgmt' ? 'MGMT' : def.key.replace('nic', '').toUpperCase()}
        </text>
      )}
    </g>
  );
});

/** Gehäuse mit Rackohren, ohne Ports. Ursprung oben links, Maße in mm. */
export const Chassis = memo(function Chassis({ typeId, name, side }: { typeId: string; name: string; side: 'front' | 'rear' }) {
  const type = deviceType(typeId);
  const H = type.units * UNIT;
  const steel = type.category === 'server' || type.category === 'nas';
  const fill = steel ? 'url(#f-steel)' : type.vendor === 'TP-Link' ? 'url(#f-dark)' : 'url(#f-black)';
  return (
    <>
      <rect x="0.6" y="0.6" width={W - 1.2} height={H - 1.2} rx="1.6" fill={side === 'rear' && steel ? 'url(#f-black)' : fill} stroke="#0b0d0e" strokeWidth=".9" />
      {[0, W - EAR].map((x) => (
        <g key={x}>
          <path d={`M${x === 0 ? EAR : x} 1V${H - 1}`} stroke="#000" strokeOpacity=".45" strokeWidth=".9" />
          {[8, H - 8].map((y) => (
            <g key={y} transform={`translate(${x + EAR / 2} ${y})`}>
              <circle r="3" fill="#aeb6b8" stroke="#40484b" strokeWidth=".6" />
              <path d="M-1.8 0H1.8M0 -1.8V1.8" stroke="#40484b" strokeWidth=".9" />
            </g>
          ))}
        </g>
      ))}
      {side === 'front' ? <Front type={type} name={name} /> : <Rear type={type} name={name} />}
    </>
  );
});
