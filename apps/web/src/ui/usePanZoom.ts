import { useCallback, useEffect, useRef, useState } from 'react';

export interface Camera {
  x: number;
  y: number;
  k: number;
}
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Insets {
  l: number;
  r: number;
  t: number;
  b: number;
}

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Schwenken und Zoomen für ein SVG: Mausrad, Ziehen, zwei Finger. */
export function usePanZoom(min: number, max: number) {
  const ref = useRef<SVGSVGElement>(null);
  const [cam, setCam] = useState<Camera>({ x: 0, y: 0, k: 1 });
  const camRef = useRef(cam);
  const frame = useRef(0);
  const apply = useCallback((c: Camera) => {
    camRef.current = c;
    setCam(c);
  }, []);
  const clamp = useCallback((k: number) => Math.min(max, Math.max(min, k)), [min, max]);

  const zoomAt = useCallback(
    (px: number, py: number, factor: number) => {
      cancelAnimationFrame(frame.current);
      const c = camRef.current;
      const k = clamp(c.k * factor);
      apply({ k, x: px - ((px - c.x) * k) / c.k, y: py - ((py - c.y) * k) / c.k });
    },
    [apply, clamp],
  );

  const fit = useCallback(
    (box: Box, insets: Insets, ms = 0) =>
      new Promise<void>((done) => {
        cancelAnimationFrame(frame.current);
        const r = ref.current?.getBoundingClientRect();
        if (!r || r.width === 0) return done();
        const w = Math.max(80, r.width - insets.l - insets.r);
        const h = Math.max(80, r.height - insets.t - insets.b);
        const k = clamp(Math.min(w / box.w, h / box.h));
        const to = {
          k,
          x: insets.l + w / 2 - (box.x + box.w / 2) * k,
          y: insets.t + h / 2 - (box.y + box.h / 2) * k,
        };
        if (!ms || reduced()) {
          apply(to);
          return done();
        }
        const from = camRef.current;
        const start = performance.now();
        // Mittelpunkt in Weltkoordinaten führen, damit die Fahrt gerade wirkt
        const cx = r.width / 2;
        const cy = r.height / 2;
        const wa = { x: (cx - from.x) / from.k, y: (cy - from.y) / from.k };
        const wb = { x: (cx - to.x) / to.k, y: (cy - to.y) / to.k };
        const step = (now: number) => {
          const t = Math.min(1, (now - start) / ms);
          const e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
          const kk = from.k * (to.k / from.k) ** e;
          const share = Math.abs(to.k - from.k) < 1e-6 ? e : (1 / from.k - 1 / kk) / (1 / from.k - 1 / to.k);
          const wx = wa.x + (wb.x - wa.x) * share;
          const wy = wa.y + (wb.y - wa.y) * share;
          apply(t < 1 ? { k: kk, x: cx - wx * kk, y: cy - wy * kk } : to);
          if (t < 1) frame.current = requestAnimationFrame(step);
          else done();
        };
        frame.current = requestAnimationFrame(step);
      }),
    [apply, clamp],
  );

  const toWorld = useCallback((clientX: number, clientY: number) => {
    const r = ref.current!.getBoundingClientRect();
    const c = camRef.current;
    return { x: (clientX - r.left - c.x) / c.k, y: (clientY - r.top - c.y) / c.k };
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const px = e.deltaMode === 1 ? e.deltaY * 18 : e.deltaY;
      zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-px * (e.ctrlKey ? 0.01 : 0.0015)));
    };
    // Zwei Finger: Abstand zoomt, Mittelpunkt schwenkt
    const touches = new Map<number, { x: number; y: number }>();
    const down = (e: PointerEvent) =>
      e.pointerType === 'touch' && touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const move = (e: PointerEvent) => {
      const own = touches.get(e.pointerId);
      if (!own) return;
      const other = [...touches].find(([id]) => id !== e.pointerId)?.[1];
      if (other) {
        const r = el.getBoundingClientRect();
        const before = Math.hypot(own.x - other.x, own.y - other.y);
        const after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
        const dx = (e.clientX - own.x) / 2;
        const dy = (e.clientY - own.y) / 2;
        apply({ ...camRef.current, x: camRef.current.x + dx, y: camRef.current.y + dy });
        if (before > 0)
          zoomAt((e.clientX + other.x) / 2 - r.left, (e.clientY + other.y) / 2 - r.top, after / before);
      }
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      multi.current = touches.size > 1;
    };
    const up = (e: PointerEvent) => {
      touches.delete(e.pointerId);
      if (touches.size === 0) multi.current = false;
    };
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('pointerdown', down, true);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      cancelAnimationFrame(frame.current);
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, [apply, zoomAt]);

  const multi = useRef(false);

  /** Startet das Schwenken. `onClick` feuert, wenn der Zeiger nicht bewegt wurde. */
  const startPan = useCallback(
    (e: React.PointerEvent, onClick?: () => void) => {
      const from = { x: e.clientX, y: e.clientY };
      const c = camRef.current;
      let moved = false;
      drag(e, {
        move: (ev) => {
          if (multi.current) return void (moved = true);
          if (!moved && Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < 4) return;
          moved = true;
          cancelAnimationFrame(frame.current);
          apply({ ...camRef.current, x: c.x + ev.clientX - from.x, y: c.y + ev.clientY - from.y });
        },
        end: () => !moved && onClick?.(),
      });
    },
    [apply],
  );

  const zoomBy = useCallback(
    (f: number) => {
      const r = ref.current!.getBoundingClientRect();
      zoomAt(r.width / 2, r.height / 2, f);
    },
    [zoomAt],
  );

  return { ref, cam, fit, toWorld, startPan, zoomBy, multi };
}

/** Verfolgt eine Zeigergeste bis zum Loslassen. */
export function drag(
  e: { pointerId: number },
  on: { move: (e: PointerEvent) => void; end?: (e: PointerEvent, cancelled: boolean) => void },
) {
  const id = e.pointerId;
  const move = (ev: PointerEvent) => ev.pointerId === id && on.move(ev);
  const finish = (cancelled: boolean) => (ev: PointerEvent) => {
    if (ev.pointerId !== id) return;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    on.end?.(ev, cancelled);
  };
  const up = finish(false);
  const cancel = finish(true);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
}
