import { ArrowLeft } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { siteById, siteIdOf, siteList, CABLE_COLORS, DEVICE_TYPES, deviceType, RACK_W, UNIT, VLANS } from '@infradesk/model';
import { cableAt, deviceLabel, farEnd, freeAt, itemOf, outage, portId, resolvePort, splitPort, trace } from '@infradesk/model';
import { connectProblem, firstFree } from '@infradesk/model';
import { addDevice, connect, removeSelection, useStore } from '../model/store';
import type { Cable, Device, Doc, Item, PortDef } from '@infradesk/model';
import { insetsFor, ZoomBar } from '../plan/PlanView';
import { Button, MARK } from '../ui/kit';
import { drag, usePanZoom } from '../ui/usePanZoom';
import { Chassis, FaceDefs, Port, type PortState } from './Faceplate';

const GAP = 150;
const FRAME = 26;
const REAR_X = RACK_W + GAP;
type Side = 'front' | 'rear';

interface Pt {
  x: number;
  y: number;
}
const topOf = (units: number, unit: number, h: number) => (units - (unit + h - 1)) * UNIT;
const rackBounds = (units: number) => ({
  x: -FRAME - 130,
  y: -58,
  w: REAR_X + RACK_W + FRAME * 2 + 140,
  h: units * UNIT + 100,
});

const portAt = (rack: Item, device: Device, def: PortDef): Pt => ({
  x: (def.side === 'rear' ? REAR_X : 0) + def.x,
  y: topOf(rack.rack!.units, device.unit!, deviceType(device.typeId).units) + def.y,
});

/** Kabelverlauf im Schrank, Zugentlastung über die Seite bei großem Abstand */
function cablePath(a: Pt, b: Pt, sa: Side, sb: Side, lane: number): string {
  if (sa !== sb) {
    const [f, r] = sa === 'front' ? [a, b] : [b, a];
    const gx = RACK_W + GAP / 2 + (lane % 9) * 5 - 20;
    return `M${f.x} ${f.y}C${f.x + 60} ${f.y + 34} ${gx} ${f.y + 10} ${gx} ${(f.y + r.y) / 2}S${r.x - 60} ${r.y + 34} ${r.x} ${r.y}`;
  }
  const base = sa === 'front' ? 0 : REAR_X;
  const dy = Math.abs(a.y - b.y);
  if (dy < UNIT * 2.6) {
    const [t, u] = a.y <= b.y ? [a, b] : [b, a];
    const sag = Math.max(16, dy * 0.45);
    return `M${t.x} ${t.y}C${t.x} ${t.y + sag} ${u.x} ${u.y - sag * 0.9} ${u.x} ${u.y}`;
  }
  const left = (a.x + b.x) / 2 - base < RACK_W / 2;
  const sx = left ? base - 9 - (lane % 5) * 3 : base + RACK_W + 9 + (lane % 5) * 3;
  return `M${a.x} ${a.y}C${a.x} ${a.y + 26} ${sx} ${a.y + 4} ${sx} ${a.y + (b.y > a.y ? 40 : -40)}L${sx} ${b.y + (b.y > a.y ? -40 : 40)}C${sx} ${b.y - 4} ${b.x} ${b.y + 26} ${b.x} ${b.y}`;
}

/** Kabel, das den Schrank nach oben verlässt */
function leavePath(p: Pt, side: Side, lane: number) {
  const base = side === 'front' ? 0 : REAR_X;
  const right = side === 'rear' || p.x - base > RACK_W / 2;
  const x = (right ? base + RACK_W + 8 : base - 8) + (right ? 1 : -1) * (lane % 8) * 1.8;
  return `M${p.x} ${p.y}C${p.x} ${p.y + 24} ${x} ${p.y + 14} ${x} ${p.y - 26}L${x} -40`;
}

interface Drawn {
  cable: Cable;
  d: string;
  leaves: boolean;
}

function drawCables(doc: Doc, rack: Item): Drawn[] {
  const out: Drawn[] = [];
  doc.cables.forEach((cable, lane) => {
    const pa = resolvePort(doc, cable.a);
    const pb = resolvePort(doc, cable.b);
    const ina = pa?.device.itemId === rack.id;
    const inb = pb?.device.itemId === rack.id;
    if (!pa || !pb || (!ina && !inb)) return;
    if (ina && inb)
      out.push({
        cable,
        leaves: false,
        d: cablePath(portAt(rack, pa.device, pa.def), portAt(rack, pb.device, pb.def), pa.def.side, pb.def.side, lane),
      });
    else {
      const p = ina ? pa : pb;
      out.push({ cable, leaves: true, d: leavePath(portAt(rack, p.device, p.def), p.def.side, lane) });
    }
  });
  return out;
}

function Frame({ units, side, title }: { units: number; side: Side; title: string }) {
  const x = side === 'front' ? 0 : REAR_X;
  const h = units * UNIT;
  return (
    <g transform={`translate(${x} 0)`}>
      <rect x={-FRAME} y={-24} width={RACK_W + FRAME * 2} height={h + 48} rx="6" fill="#2b3134" stroke="#0e1011" strokeWidth="1.5" />
      <rect x={-FRAME + 3} y={-21} width={RACK_W + FRAME * 2 - 6} height="3" rx="1.5" fill="#59646a" />
      <rect x="0" y="0" width={RACK_W} height={h} fill="#0c0e0f" />
      {Array.from({ length: units }, (_, i) => {
        const y = h - (i + 1) * UNIT;
        return (
          <g key={i}>
            <path d={`M16 ${y}H${RACK_W - 16}`} stroke="#23292b" strokeWidth=".8" />
            {[6, 22, 38].flatMap((dy) => [5, RACK_W - 11].map((px) => <rect key={`${dy}${px}`} x={px} y={y + dy - 3} width="6" height="6" fill="#363e41" />))}
            <text x={side === 'front' ? -FRAME / 2 : RACK_W + FRAME / 2} y={y + UNIT / 2 + 3.5} fontSize="10" textAnchor="middle" fill="#b9c1c3" fontWeight="500">
              {i + 1}
            </text>
          </g>
        );
      })}
      <text x={RACK_W / 2} y={-34} fontSize="17" fontWeight="650" textAnchor="middle" fill="var(--ink)">
        {title}
      </text>
    </g>
  );
}

type Moving = { typeId: string; name: string; unit?: number; ok: boolean; id?: string };

export function RackView() {
  const doc = useStore((s) => s.doc);
  const rackId = useStore((s) => s.rackId);
  const selection = useStore((s) => s.selection);
  const traced = useStore((s) => s.traced);
  const outageId = useStore((s) => s.outageId);
  const cableColor = useStore((s) => s.cableColor);
  const preview = useStore((s) => s.preview);
  const { set, select, traceFrom, update, endGesture, say } = useStore.getState();
  const [vlanView, setVlanView] = useState(false);
  const [moving, setMoving] = useState<Moving>();
  const [pulling, setPulling] = useState<{ from: string; to: Pt; over?: string }>();
  const [hover, setHover] = useState<string>();
  const { ref, cam, fit, toWorld, startPan, zoomBy, multi } = usePanZoom(0.25, 7);

  const racks = doc.items.filter((i) => i.rack);
  const siteId = useStore((s) => s.siteId);
  const rack = racks.find((i) => i.id === rackId) ?? racks.find((i) => siteIdOf(i) === siteId) ?? racks[0];
  const units = rack?.rack?.units ?? 0;

  const fitAll = useCallback(
    (ms = 400) => {
      const s = useStore.getState();
      return fit(rackBounds(units), insetsFor(window.innerWidth >= 1700 || !!s.selection, true), ms);
    },
    [fit, units],
  );
  useLayoutEffect(() => {
    if (units) void fitAll(0);
  }, [fitAll, units, rack?.id]);

  const drawn = useMemo(() => (rack ? drawCables(doc, rack) : []), [doc, rack]);
  const path = useMemo(() => (traced ? trace(doc, traced) : undefined), [doc, traced]);
  const lost = useMemo(() => (outageId ? outage(doc, outageId).add(outageId) : new Set<string>()), [doc, outageId]);
  const inside = useMemo(() => (rack ? doc.devices.filter((d) => d.itemId === rack.id && d.unit !== undefined) : []), [doc, rack]);

  const nearestPort = (p: Pt): string | undefined => {
    let best: string | undefined;
    let dist = 11;
    for (const d of inside)
      for (const def of deviceType(d.typeId).ports) {
        const q = portAt(rack!, d, def);
        const n = Math.hypot(q.x - p.x, q.y - p.y);
        if (n < dist) {
          dist = n;
          best = portId(d.id, def.key);
        }
      }
    return best;
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest('input,textarea,select,dialog')) return;
      const s = useStore.getState();
      if (e.key === 'Escape') {
        if (s.selection || s.traced || s.outageId) set({ selection: undefined, traced: undefined, outageId: undefined });
        else set({ view: 'plan', siteId: siteIdOf(s.doc.items.find((i) => i.id === s.rackId)) });
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && s.selection?.type === 'cable') removeSelection(s.selection);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [set]);

  if (!rack)
    return (
      <div className="absolute inset-0 grid place-items-center p-6">
        <div className="float max-w-sm p-6 text-center">
          <h2 className="text-lg font-semibold">Noch kein Schrank im Plan</h2>
          <p className="mt-1 mb-4 text-soft">Zieh im Raumplan einen Netzwerk- oder Serverschrank an seinen Platz.</p>
          <Button variant="solid" onClick={() => set({ view: 'plan', editing: true })}>
            Zum Raumplan
          </Button>
        </div>
      </div>
    );

  /* ---------- Geräte ziehen ---------- */

  const unitAt = (y: number, size: number) => units - Math.round(y / UNIT - size / 2) - size + 1;

  const slot = (p: Pt, typeId: string, id?: string, grab = 0): Pick<Moving, 'unit' | 'ok'> => {
    const size = deviceType(typeId).units;
    if (p.x < -40 || p.x > RACK_W + 40 || p.y < -40 || p.y > units * UNIT + 40) return { ok: false };
    const unit = Math.min(units - size + 1, Math.max(1, unitAt(p.y - grab, size)));
    return { unit, ok: freeAt(doc, rack.id, unit, size, id) };
  };

  const dragType = (e: React.PointerEvent, typeId: string) => {
    const from = { x: e.clientX, y: e.clientY };
    let moved = false;
    const name = deviceType(typeId).model;
    drag(e, {
      move: (ev) => {
        if (!moved && Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < 5) return;
        moved = true;
        setMoving({ typeId, name, ...slot(toWorld(ev.clientX, ev.clientY), typeId) });
      },
      end: (ev, cancelled) => {
        setMoving(undefined);
        if (!moved) return;
        window.addEventListener('click', (c) => c.stopPropagation(), { capture: true, once: true });
        if (cancelled) return;
        const s = slot(toWorld(ev.clientX, ev.clientY), typeId);
        if (s.unit !== undefined && !addDevice(typeId, rack.id, s.unit)) say('Dieser Platz ist schon belegt.');
      },
    });
  };
  const addType = (typeId: string) => {
    const u = firstFree(doc, rack.id, deviceType(typeId).units);
    if (u === undefined) say('Im Schrank ist kein passender Platz mehr frei.');
    else addDevice(typeId, rack.id, u);
  };

  const dragDevice = (e: React.PointerEvent, device: Device) => {
    if (e.button === 2) return;
    e.stopPropagation();
    const start = toWorld(e.clientX, e.clientY);
    const from = { x: e.clientX, y: e.clientY };
    const size = deviceType(device.typeId).units;
    const grab = start.y - (topOf(units, device.unit!, size) + (size * UNIT) / 2);
    let moved = false;
    drag(e, {
      move: (ev) => {
        if (multi.current) return;
        if (!moved && Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < 5) return;
        moved = true;
        const p = toWorld(ev.clientX, ev.clientY);
        setMoving({ typeId: device.typeId, name: device.name, id: device.id, ...slot({ x: p.x, y: p.y }, device.typeId, device.id, grab) });
      },
      end: (ev, cancelled) => {
        setMoving(undefined);
        if (cancelled) return;
        if (!moved) return set({ selection: { type: 'device', id: device.id }, traced: undefined });
        const s = slot(toWorld(ev.clientX, ev.clientY), device.typeId, device.id, grab);
        if (s.unit === undefined || s.unit === device.unit) return;
        if (!s.ok) return say('Dieser Platz ist schon belegt.');
        update((d) => void (d.devices.find((x) => x.id === device.id)!.unit = s.unit));
        endGesture();
      },
    });
  };

  const pullCable = (e: React.PointerEvent, port: string) => {
    if (e.button === 2) return;
    e.stopPropagation();
    const from = { x: e.clientX, y: e.clientY };
    const used = !!cableAt(doc, port);
    let moved = false;
    drag(e, {
      move: (ev) => {
        if (!moved && Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < 5) return;
        if (!moved && used) say('An diesem Port steckt schon ein Kabel.');
        moved = true;
        if (used || multi.current) return;
        const to = toWorld(ev.clientX, ev.clientY);
        const over = nearestPort(to);
        setPulling({ from: port, to, over: over === port ? undefined : over });
      },
      end: (ev, cancelled) => {
        setPulling(undefined);
        if (cancelled) return;
        if (!moved) {
          select({ type: 'port', id: port });
          traceFrom(port);
          return;
        }
        const over = nearestPort(toWorld(ev.clientX, ev.clientY));
        if (!used && over && over !== port) connect(port, over);
      },
    });
  };

  const stateOf = (device: Device, def: PortDef): PortState => {
    const id = portId(device.id, def.key);
    const vlan = vlanView ? VLANS.find((v) => v.id === doc.vlans[id])?.color : undefined;
    return {
      color: cableAt(doc, id)?.color,
      vlan,
      traced: path?.ports.includes(id),
      selected: selection?.type === 'port' && selection.id === id,
      dead: lost.has(device.id) || (!!outageId && lost.has(farEnd(doc, id)?.device.id ?? '')),
      target: pulling?.over === id ? (connectProblem(doc, pulling.from, id) ? 'no' : 'yes') : undefined,
    };
  };

  const pullFrom = pulling && resolvePort(doc, pulling.from);
  const pullStart = pullFrom && portAt(rack, pullFrom.device, pullFrom.def);
  const tip = hover ? resolvePort(doc, hover) : undefined;
  const tipEnd = hover ? farEnd(doc, hover) : undefined;
  const tipAt = tip && tip.device.itemId === rack.id && tip.device.unit !== undefined ? portAt(rack, tip.device, tip.def) : undefined;

  const drawDevice = (d: Device, side: Side) => {
    const type = deviceType(d.typeId);
    const y = topOf(units, d.unit!, type.units);
    const selected = selection?.type === 'device' && selection.id === d.id;
    const dimmed = moving?.id === d.id;
    return (
      <g key={d.id} transform={`translate(${side === 'front' ? 0 : REAR_X} ${y})`} opacity={dimmed ? 0.3 : 1}>
        <g
          data-device={d.name}
          data-side={side}
          role="button"
          tabIndex={side === 'front' ? 0 : -1}
          aria-label={`${d.name}, ${type.model}, HE ${d.unit}`}
          onKeyDown={(e) => e.key === 'Enter' && set({ selection: { type: 'device', id: d.id }, traced: undefined })}
          onPointerDown={(e) => (side === 'front' ? dragDevice(e, d) : (e.stopPropagation(), startPan(e, () => set({ selection: { type: 'device', id: d.id }, traced: undefined }))))}
          onDoubleClick={() =>
            void fit(
              { x: side === 'front' ? 0 : REAR_X, y: y - UNIT, w: RACK_W, h: (type.units + 2) * UNIT },
              insetsFor(true, true),
              420,
            )
          }
          style={{ cursor: side === 'front' ? 'grab' : 'pointer', outline: 'none' }}
        >
          <Chassis typeId={d.typeId} name={d.name} side={side} />
          {lost.has(d.id) && <rect width={RACK_W} height={type.units * UNIT} fill="#c21d2e" opacity=".38" />}
          {selected && <rect x="-2.5" y="-2.5" width={RACK_W + 5} height={type.units * UNIT + 5} rx="4" fill="none" stroke="var(--trace)" strokeWidth="3" />}
        </g>
      </g>
    );
  };

  const drawPorts = (d: Device) => {
    const type = deviceType(d.typeId);
    const y = topOf(units, d.unit!, type.units);
    return type.ports.map((def) => {
      const id = portId(d.id, def.key);
      return (
        <g key={id} transform={`translate(${def.side === 'front' ? 0 : REAR_X} ${y})`} opacity={moving?.id === d.id ? 0.3 : 1}>
          <Port def={def} state={stateOf(d, def)} />
        </g>
      );
    });
  };

  /** Griffflächen der Ports, über den Kabeln, damit der Port immer Vorrang hat */
  const portHits = (d: Device) => {
    const type = deviceType(d.typeId);
    const y = topOf(units, d.unit!, type.units);
    return type.ports.map((def) => {
      const id = portId(d.id, def.key);
      return (
        <rect
          key={id}
          data-port={`${d.name}:${def.key}`}
          x={(def.side === 'front' ? 0 : REAR_X) + def.x - 7}
          y={y + def.y - 7.4}
          width="14"
          height="14.8"
          fill="transparent"
          style={{ cursor: 'crosshair' }}
          onPointerDown={(e) => pullCable(e, id)}
          onPointerEnter={() => setHover(id)}
          onPointerLeave={() => setHover((h) => (h === id ? undefined : h))}
        />
      );
    });
  };

  const quiet = !!path?.cables.length || !!outageId;

  return (
    <div className="enter-rack absolute inset-0">
      <svg
        ref={ref}
        className="scene size-full"
        role="group"
        aria-label={`${rack.name}, Vorder- und Rückseite`}
        style={{ cursor: 'grab' }}
        onPointerDown={(e) => e.button !== 2 && startPan(e, () => set({ selection: undefined, traced: undefined }))}
      >
        <FaceDefs />
        <g transform={`translate(${cam.x} ${cam.y}) scale(${cam.k})`}>
          <Frame units={units} side="front" title="Vorderseite" />
          <Frame units={units} side="rear" title="Rückseite" />
          {inside.map((d) => drawDevice(d, 'front'))}
          {inside.map((d) => drawDevice(d, 'rear'))}

          <g pointerEvents="none">
            {inside
              .filter((d) => !['blank', 'cable-guide'].includes(deviceType(d.typeId).category))
              .map((d) => {
                const h = deviceType(d.typeId).units;
                return (
                  <text key={d.id} x={-FRAME - 9} y={topOf(units, d.unit!, h) + (h * UNIT) / 2 + 5} fontSize={Math.min(13 / cam.k, 21)} fontWeight="600" textAnchor="end" fill={lost.has(d.id) ? 'var(--bad)' : 'var(--ink)'}>
                    {d.name}
                  </text>
                );
              })}
          </g>

          {preview && (
            <g data-preview pointerEvents="none" fill="none" strokeWidth="4">
              {inside.filter((d) => preview.marks.has(d.id)).map((d) => (
                <rect key={d.id} data-mark={preview.marks.get(d.id)} x="-3" y={topOf(units, d.unit!, deviceType(d.typeId).units) - 3} width={RACK_W + 6} height={deviceType(d.typeId).units * UNIT + 6} rx="4" stroke={MARK[preview.marks.get(d.id)!]} />
              ))}
              {drawn.filter((c) => preview.marks.has(c.cable.id)).map((c) => (
                <path key={c.cable.id} d={c.d} stroke={MARK[preview.marks.get(c.cable.id)!]} strokeWidth="9" strokeOpacity=".5" />
              ))}
              {preview.before.devices.filter((d) => d.itemId === rack.id && d.unit !== undefined && !doc.devices.some((x) => x.id === d.id)).map((d) => (
                <g key={d.id} data-mark="gone" transform={`translate(0 ${topOf(units, d.unit!, deviceType(d.typeId).units)})`}>
                  <g opacity=".35">
                    <Chassis typeId={d.typeId} name={d.name} side="front" />
                  </g>
                  <rect x="-3" y="-3" width={RACK_W + 6} height={deviceType(d.typeId).units * UNIT + 6} rx="4" stroke={MARK.gone} strokeDasharray="10 6" />
                </g>
              ))}
            </g>
          )}

          {moving?.unit !== undefined && (
            <g transform={`translate(0 ${topOf(units, moving.unit, deviceType(moving.typeId).units)})`} pointerEvents="none">
              <g opacity=".85">
                <Chassis typeId={moving.typeId} name={moving.name} side="front" />
                {deviceType(moving.typeId).ports.filter((p) => p.side === 'front').map((p) => (
                  <Port key={p.key} def={p} />
                ))}
              </g>
              <rect x="-2" y="-2" width={RACK_W + 4} height={deviceType(moving.typeId).units * UNIT + 4} rx="4" fill={moving.ok ? 'none' : '#c21d2e'} fillOpacity=".4" stroke={moving.ok ? '#4be08e' : '#ff5563'} strokeWidth="3.5" />
            </g>
          )}

          {inside.map(drawPorts)}

          <g fill="none" strokeLinecap="round" pointerEvents={pulling || moving ? 'none' : 'stroke'} opacity={moving ? 0.25 : 1}>
            {drawn
              .filter((c) => !path?.cables.includes(c.cable.id))
              .map(({ cable, d }) => (
                <g
                  key={cable.id}
                  data-cable={cable.id}
                  opacity={quiet ? 0.14 : 0.92}
                  style={{ cursor: 'pointer' }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    startPan(e, () => set({ selection: { type: 'cable', id: cable.id }, traced: cable.a, outageId: undefined }));
                  }}
                >
                  <path d={d} stroke="#000" strokeOpacity=".4" strokeWidth="4.8" />
                  <path d={d} stroke={cable.color} strokeWidth="3.2" />
                </g>
              ))}
          </g>
          {path && (
            <g fill="none" strokeLinecap="round" pointerEvents="none" data-trace>
              {drawn
                .filter((c) => path.cables.includes(c.cable.id))
                .map(({ cable, d }) => (
                  <g key={cable.id}>
                    <path d={d} stroke="#fff" strokeOpacity=".9" strokeWidth="7.4" />
                    <path d={d} stroke="var(--trace)" strokeWidth="5" />
                    <path d={d} stroke="#fff" strokeWidth="1.8" strokeDasharray="6 18" className="flow" />
                  </g>
                ))}
            </g>
          )}
          {drawn
            .filter((c) => c.leaves && path?.cables.includes(c.cable.id))
            .map(({ cable }) => {
              const inA = resolvePort(doc, cable.a)!;
              const own = inA.device.itemId === rack.id ? inA : resolvePort(doc, cable.b)!;
              const other = own === inA ? resolvePort(doc, cable.b)! : inA;
              const target = itemOf(doc, other.device);
              const text = `nach ${target?.rack ? target.name : deviceLabel(doc, other.device)}`;
              const side = own.def.side;
              const w = text.length * 7.4 + 20;
              const x = side === 'rear' ? REAR_X + RACK_W + 30 - w : 130;
              return (
                <g key={cable.id} transform={`translate(${x} -56)`} pointerEvents="none">
                  <rect width={w} height="24" rx="6" fill="var(--trace)" />
                  <text x={w / 2} y="16.4" fontSize="13" fontWeight="700" textAnchor="middle" fill="#17100d">
                    {text}
                  </text>
                </g>
              );
            })}
          {inside.map(portHits)}
          {pulling && pullStart && (
            <path
              d={`M${pullStart.x} ${pullStart.y}Q${(pullStart.x + pulling.to.x) / 2} ${Math.max(pullStart.y, pulling.to.y) + 40} ${pulling.to.x} ${pulling.to.y}`}
              fill="none"
              stroke={cableColor}
              strokeWidth="4"
              strokeLinecap="round"
              pointerEvents="none"
            />
          )}
        </g>
      </svg>

      {tip && tipAt && !moving && (
        <div
          className="float pointer-events-none absolute z-10 -translate-x-1/2 px-2.5 py-1.5 text-[13px] whitespace-nowrap"
          style={{ left: tipAt.x * cam.k + cam.x, top: tipAt.y * cam.k + cam.y + 9 * cam.k + 6 }}
        >
          <b className="font-semibold">
            {tip.device.name}, Port {tip.def.label}
          </b>
          <div className="text-soft">{tipEnd ? deviceLabel(doc, tipEnd.device) : cableAt(doc, tip.id) ? 'Endet an freiem Port' : 'Frei, zum Verkabeln ziehen'}</div>
        </div>
      )}

      <div className="absolute top-[68px] left-4 flex max-w-[calc(100%-2rem)] flex-wrap items-center gap-2">
        <div className="float flex min-w-0 items-center gap-1 p-1">
          <Button variant="ghost" className="shrink-0" icon={<ArrowLeft size={17} />} onClick={() => set({ view: 'plan', siteId: siteIdOf(rack), selection: undefined })}>
            <span className="max-[599px]:sr-only">Raumplan</span>
          </Button>
          <select
            aria-label="Schrank wählen"
            className="min-h-9 min-w-0 rounded-lg bg-sunk px-2 font-semibold"
            value={rack.id}
            onChange={(e) => set({ rackId: e.target.value, selection: undefined })}
          >
            {racks.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
                {siteList(doc).length > 1 && ` (${siteById(doc, siteIdOf(r))?.name})`}
              </option>
            ))}
          </select>
          <Button variant="ghost" className="shrink-0" aria-pressed={selection?.type === 'item'} onClick={() => set({ selection: { type: 'item', id: rack.id }, traced: undefined })}>
            <span>
              Details<span className="max-[599px]:sr-only"> und Fotos</span>
            </span>
          </Button>
        </div>
      </div>

      <aside
        aria-label="Gerätebibliothek"
        className="float absolute top-[124px] bottom-4 left-4 flex w-[212px] flex-col overflow-y-auto p-3 max-[799px]:hidden"
      >
        <h3 className="mb-1.5 text-[13px] font-semibold text-soft">Kabelfarbe</h3>
        <div className="mb-3 flex gap-1.5">
          {CABLE_COLORS.map((c) => (
            <button
              key={c.id}
              type="button"
              aria-label={c.name}
              title={c.name}
              aria-pressed={cableColor === c.id}
              onClick={() => set({ cableColor: c.id })}
              className="size-7 rounded-full"
              style={{ background: c.id, boxShadow: cableColor === c.id ? '0 0 0 2px var(--panel), 0 0 0 4px var(--ink)' : undefined }}
            />
          ))}
        </div>
        <label className="mb-3 flex min-h-8 items-center gap-2 text-sm">
          <input type="checkbox" checked={vlanView} onChange={(e) => setVlanView(e.target.checked)} className="size-4 accent-ink" />
          VLANs an den Ports zeigen
        </label>
        {vlanView && (
          <ul className="mb-3 grid grid-cols-2 gap-y-1 text-[13px]">
            {VLANS.map((v) => (
              <li key={v.id} className="flex items-center gap-1.5">
                <span className="size-3 rounded-[3px]" style={{ background: v.color }} />
                {v.name}
              </li>
            ))}
          </ul>
        )}
        <h3 className="mb-1.5 text-[13px] font-semibold text-soft">In den Schrank ziehen</h3>
        <div className="flex flex-col gap-1.5">
          {DEVICE_TYPES.filter((t) => t.units > 0).map((t) => (
            <button
              key={t.id}
              type="button"
              data-type={t.id}
              title="Ziehen oder anklicken"
              onPointerDown={(e) => e.button === 0 && dragType(e, t.id)}
              onClick={() => addType(t.id)}
              className="touch-none rounded-lg bg-sunk p-1.5 text-left hover:ring-2 hover:ring-ink"
            >
              <svg viewBox={`0 0 ${RACK_W} ${t.units * UNIT}`} className="w-full" aria-hidden>
                <Chassis typeId={t.id} name="" side="front" />
                {t.ports.filter((p) => p.side === 'front').map((p) => (
                  <Port key={p.key} def={p} />
                ))}
              </svg>
              <span className="mt-1 block text-[13px] leading-tight font-medium">{t.model}</span>
              {t.hint && <span className="block text-[13px] leading-tight text-soft">{t.hint}</span>}
            </button>
          ))}
        </div>
      </aside>
      <ZoomBar onZoom={zoomBy} onFit={() => void fitAll()} shifted={!!selection} />
    </div>
  );
}

export const portName = (doc: Doc, id: string) => {
  const p = resolvePort(doc, id);
  return p ? `${p.device.name}, Port ${p.def.label}` : splitPort(id)[0];
};
