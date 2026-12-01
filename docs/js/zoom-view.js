// Shared zoom maths + the phone-side pinch/pan controller.
// A view is { scale, cx, cy }: scale 1..5, (cx, cy) = the point of the slide image (0..1 of the *picture*, not of the
// letterboxed box) that sits in the centre of the screen. Phone and stage have different box sizes, so they both turn
// the same normalized view into pixels with their own size.

export const MIN_SCALE = 1;
export const MAX_SCALE = 5;
export const FIT_VIEW = Object.freeze({ scale: 1, cx: 0.5, cy: 0.5 });

const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** Where the picture sits inside a W×H box (object-fit: contain, or cover). */
export function contentRect(W, H, nw, nh, cover = false) {
  if (!nw || !nh || !W || !H) return { x0: 0, y0: 0, w: W || 1, h: H || 1 };
  const k = cover ? Math.max(W / nw, H / nh) : Math.min(W / nw, H / nh);
  const w = nw * k;
  const h = nh * k;
  return { x0: (W - w) / 2, y0: (H - h) / 2, w, h };
}

/** Clamp scale to 1..5 and keep the visible window inside the picture. */
export function clampView(view, rect, W, H) {
  const scale = clamp(num(view?.scale, 1), MIN_SCALE, MAX_SCALE);
  const fit = (c, box, size) => {
    const win = Math.min(1, box / (scale * size)); // visible fraction of the picture
    if (win >= 1) return 0.5;
    return clamp(num(c, 0.5), win / 2, 1 - win / 2);
  };
  return { scale, cx: fit(view?.cx, W, rect.w), cy: fit(view?.cy, H, rect.h) };
}

/** CSS transform (transform-origin: 0 0) that puts the view centre in the middle of the W×H box. */
export function viewToTransform(view, rect, W, H) {
  const px = rect.x0 + view.cx * rect.w;
  const py = rect.y0 + view.cy * rect.h;
  return { scale: view.scale, tx: W / 2 - view.scale * px, ty: H / 2 - view.scale * py };
}

export function transformCss(t) {
  return t.scale <= 1.0001 ? '' : `translate(${t.tx.toFixed(2)}px, ${t.ty.toFixed(2)}px) scale(${t.scale.toFixed(4)})`;
}

export function isFit(view) {
  return !view || view.scale <= 1.0001;
}

/**
 * Pinch / pan controller for a surface element.
 *  - two fingers: zoom around the pinch centre (and pan with the centre);
 *  - one finger while zoomed: pan;  one finger at 1x: nothing (the page can ignore it);
 *  - double-tap: back to fit.
 * getGeometry() -> { W, H, rect } of the surface, onView(view) live, onEnd(view) when the last finger lifts / on reset.
 */
export function createZoomGesture(surface, { getGeometry, onView, onEnd, isEnabled = () => true }) {
  const ptrs = new Map();
  let view = { ...FIT_VIEW };
  let anchor = null;
  let moved = false;
  let touched = false;
  let startPos = null;
  let lastTap = { t: 0, x: 0, y: 0 };

  const local = (e) => {
    const r = surface.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const mid = () => {
    let x = 0, y = 0;
    for (const p of ptrs.values()) { x += p.x; y += p.y; }
    return { x: x / ptrs.size, y: y / ptrs.size };
  };
  const dist = () => {
    const [a, b] = [...ptrs.values()];
    return b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  function begin() {
    if (!ptrs.size) { anchor = null; return; }
    const { W, H, rect } = getGeometry();
    const m = mid();
    anchor = {
      ax: rect.x0 + view.cx * rect.w + (m.x - W / 2) / view.scale, // picture point (px) under the fingers
      ay: rect.y0 + view.cy * rect.h + (m.y - H / 2) / view.scale,
      s0: view.scale,
      d0: dist(),
    };
  }
  function update() {
    if (!anchor || !ptrs.size) return;
    const { W, H, rect } = getGeometry();
    const m = mid();
    const scale = ptrs.size >= 2 && anchor.d0 > 8 ? clamp(anchor.s0 * (dist() / anchor.d0), MIN_SCALE, MAX_SCALE) : view.scale;
    const next = clampView(
      {
        scale,
        cx: (anchor.ax - (m.x - W / 2) / scale - rect.x0) / rect.w,
        cy: (anchor.ay - (m.y - H / 2) / scale - rect.y0) / rect.h,
      },
      rect, W, H
    );
    view = next;
    touched = true;
    onView?.(view);
  }
  function reset(emit = true) {
    const was = !isFit(view);
    view = { ...FIT_VIEW };
    if (emit && was) {
      onView?.(view);
      onEnd?.(view);
    }
  }

  surface.addEventListener('pointerdown', (e) => {
    if (!isEnabled() || e.target.closest?.('[data-zoom-ignore]')) return;
    try { surface.setPointerCapture(e.pointerId); } catch {}
    ptrs.set(e.pointerId, local(e));
    if (ptrs.size === 1) { moved = false; touched = false; startPos = local(e); }
    else moved = true;
    begin();
    e.preventDefault();
  });
  surface.addEventListener('pointermove', (e) => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, local(e));
    if (startPos && Math.hypot(local(e).x - startPos.x, local(e).y - startPos.y) > 8) moved = true;
    if (ptrs.size === 1 && isFit(view)) return; // one finger at 1x: nothing to pan
    update();
    e.preventDefault();
  });
  const up = (e) => {
    if (!ptrs.has(e.pointerId)) return;
    const wasSingle = ptrs.size === 1;
    ptrs.delete(e.pointerId);
    if (ptrs.size) { begin(); return; }
    anchor = null;
    if (e.type === 'pointerup' && wasSingle && !moved) {
      const now = Date.now();
      const p = local(e);
      if (now - lastTap.t < 320 && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 32) {
        lastTap.t = 0;
        reset(true);
        return;
      }
      lastTap = { t: now, x: p.x, y: p.y };
    }
    if (touched) {
      if (view.scale < 1.03) view = { ...FIT_VIEW };
      onView?.(view);
      onEnd?.(view);
    }
    touched = false;
  };
  surface.addEventListener('pointerup', up);
  surface.addEventListener('pointercancel', up);
  surface.addEventListener('dblclick', (e) => { e.preventDefault(); });

  return {
    getView: () => ({ ...view }),
    isZoomed: () => !isFit(view),
    isActive: () => ptrs.size > 0,
    reset,
    /** Adopt a view from outside (e.g. the stage's state) without emitting events. */
    setView(v) { view = { ...FIT_VIEW, ...v }; },
  };
}
