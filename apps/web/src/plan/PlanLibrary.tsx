import { SquareDashedMousePointer } from 'lucide-react';
import type { Item, Opening } from '@infradesk/model';
import { ItemShape, OpeningShape } from './shapes';

export interface Tool {
  id: string;
  label: string;
  item?: Omit<Item, 'id' | 'x' | 'y'>;
  opening?: Pick<Opening, 'kind' | 'len'>;
  /** Gerät, das mit dem Möbel zusammen angelegt wird */
  typeId?: string;
  numbered?: boolean;
}

const item = (
  kind: Item['kind'],
  label: string,
  w: number,
  h: number,
  more: Partial<Tool> & { rack?: Item['rack'] } = {},
): Tool => {
  const { rack, ...tool } = more;
  return { id: `${kind}-${label}`, label, item: { kind, name: label, w, h, rot: 0, rack }, ...tool };
};

const GROUPS: { title: string; tools: Tool[] }[] = [
  {
    title: 'Wand',
    tools: [
      { id: 'door', label: 'Tür', opening: { kind: 'door', len: 90 } },
      { id: 'window', label: 'Fenster', opening: { kind: 'window', len: 160 } },
    ],
  },
  {
    title: 'Technik',
    tools: [
      item('rack', 'Netzwerkschrank', 80, 80, { rack: { units: 18, purpose: 'network' } }),
      item('rack', 'Serverschrank', 80, 100, { rack: { units: 24, purpose: 'server' } }),
      item('outlet', 'Dose', 18, 10, { typeId: 'outlet-2', numbered: true }),
      item('ap', 'Access Point', 24, 24, { typeId: 'eap670', numbered: true }),
      item('gateway', 'Firewall', 44, 30, { typeId: 'firewall-desk', numbered: true }),
      item('printer', 'Drucker', 60, 60, { typeId: 'printer', numbered: true }),
      item('tv', 'Display', 130, 12, { typeId: 'tv' }),
    ],
  },
  {
    title: 'Möbel',
    tools: [
      item('desk', 'Schreibtisch', 160, 80),
      item('table', 'Tisch', 200, 100),
      item('cabinet', 'Regal', 120, 40),
      item('sofa', 'Sofa', 170, 70),
      item('kitchen', 'Küchenzeile', 300, 60),
      item('plant', 'Pflanze', 50, 50),
    ],
  },
];

function Preview({ tool }: { tool: Tool }) {
  if (tool.opening) {
    const door = tool.opening.kind === 'door';
    return (
      <svg viewBox={door ? '-60 -100 120 116' : '-95 -30 190 60'} className="h-10 w-full" aria-hidden>
        <rect x="-95" y="-6" width="190" height="12" fill="var(--wall)" />
        <OpeningShape o={{ id: 'p', x: 0, y: 0, dir: 'h', flip: 0, ...tool.opening }} selected={false} />
      </svg>
    );
  }
  const it = tool.item!;
  const seat = it.kind === 'desk' ? 50 : it.kind === 'table' ? 26 : 6;
  return (
    <svg viewBox={`${-it.w / 2 - 8} ${-it.h / 2 - 8} ${it.w + 16} ${it.h + 8 + seat}`} className="h-10 w-full" aria-hidden>
      <ItemShape item={{ ...it, id: 'p', x: 0, y: 0 }} />
    </svg>
  );
}

export function PlanLibrary({
  drawing,
  onDraw,
  onDrag,
  onAdd,
}: {
  drawing: boolean;
  onDraw: () => void;
  onDrag: (e: React.PointerEvent, tool: Tool) => void;
  onAdd: (tool: Tool) => void;
}) {
  return (
    <aside
      aria-label="Bausteine"
      className="float absolute top-[68px] bottom-4 left-4 w-[212px] overflow-y-auto p-3 max-[799px]:top-auto max-[799px]:right-3 max-[799px]:bottom-3 max-[799px]:left-3 max-[799px]:max-h-[30dvh] max-[799px]:w-auto"
    >
      <button
        type="button"
        aria-pressed={drawing}
        onClick={onDraw}
        className={`flex min-h-11 w-full items-center justify-center gap-2 rounded-lg font-medium ${drawing ? 'bg-trace text-black' : 'bg-ink text-panel'}`}
      >
        <SquareDashedMousePointer size={18} />
        {drawing ? 'Raum aufziehen …' : 'Raum zeichnen'}
      </button>
      {GROUPS.map((g) => (
        <section key={g.title}>
          <h3 className="mt-4 mb-1.5 text-[13px] font-semibold text-soft">{g.title}</h3>
          <div className="grid grid-cols-2 gap-1.5 max-[799px]:grid-cols-4">
            {g.tools.map((t) => (
              <button
                key={t.id}
                type="button"
                title="In den Plan ziehen oder anklicken"
                onPointerDown={(e) => e.button === 0 && onDrag(e, t)}
                onClick={() => onAdd(t)}
                className="flex touch-none flex-col items-center gap-1 rounded-lg bg-sunk px-1 pt-2 pb-1.5 text-[13px] leading-tight hover:ring-2 hover:ring-ink"
              >
                <Preview tool={t} />
                <span className="hyphens-auto">{t.label}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </aside>
  );
}
