import { ChevronRight, X } from 'lucide-react';
import { useMemo } from 'react';
import { itemOf, personOf, resolvePort, trace, type PortRef } from '@infradesk/model';
import { showDevice, useStore } from '../model/store';
import { IconButton } from '../ui/kit';

/** Der Kabelweg als Kette, jede Station führt zum Gerät. */
export function TraceStrip() {
  const doc = useStore((s) => s.doc);
  const traced = useStore((s) => s.traced);
  const { traceFrom } = useStore.getState();
  const hops = useMemo(() => {
    if (!traced) return [];
    const t = trace(doc, traced);
    if (!t.cables.length) return [];
    const list: { ref: PortRef; ports: string[] }[] = [];
    for (const id of t.ports) {
      const ref = resolvePort(doc, id)!;
      const last = list[list.length - 1];
      if (last?.ref.device.id === ref.device.id) last.ports.push(id);
      else list.push({ ref, ports: [id] });
    }
    return list;
  }, [doc, traced]);
  if (!hops.length) return null;
  return (
    <nav aria-label="Kabelweg" className="float rise flex max-w-full items-center gap-1 overflow-x-auto p-1.5">
      {hops.map(({ ref, ports }, i) => {
        const person = personOf(doc, ref.device);
        const front = ports.map((p) => resolvePort(doc, p)!).find((p) => p.def.side === 'front') ?? ref;
        const place = itemOf(doc, ref.device);
        return (
          <div key={ref.device.id} className="flex shrink-0 items-center gap-1">
            {i > 0 && <ChevronRight size={16} className="text-trace" aria-hidden />}
            <button
              type="button"
              onClick={() => showDevice(ref.device.id, front.id)}
              className="rounded-lg px-2.5 py-1 text-left leading-tight hover:bg-sunk"
            >
              <span className="block text-sm font-semibold whitespace-nowrap">{person ? `${person.name}, ${ref.device.name}` : ref.device.name}</span>
              <span className="block text-[13px] whitespace-nowrap text-soft">
                {front.def.key === 'lan' ? (person ? place?.name : 'Netzwerkanschluss') : `Port ${front.def.label}`}
              </span>
            </button>
          </div>
        );
      })}
      <IconButton label="Kabelweg ausblenden" onClick={() => traceFrom(undefined)}>
        <X size={17} />
      </IconButton>
    </nav>
  );
}
