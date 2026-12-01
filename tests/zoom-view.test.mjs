import test from 'node:test';
import assert from 'node:assert/strict';
import { contentRect, clampView, viewToTransform, transformCss, isFit, FIT_VIEW, MAX_SCALE } from '../docs/js/zoom-view.js';

test('contentRect letterboxes (contain) and crops (cover)', () => {
  const r = contentRect(1000, 1000, 1600, 900);
  assert.equal(Math.round(r.w), 1000);
  assert.equal(Math.round(r.h), 563);
  assert.equal(Math.round(r.y0), 219);
  const c = contentRect(1000, 1000, 1600, 900, true);
  assert.equal(Math.round(c.h), 1000);
});

test('clampView limits scale to 1..5 and keeps the window inside the picture', () => {
  const W = 1600, H = 900, rect = contentRect(W, H, 1600, 900);
  assert.deepEqual(clampView({ scale: 0.2, cx: 0.9, cy: 0.1 }, rect, W, H), { scale: 1, cx: 0.5, cy: 0.5 });
  assert.equal(clampView({ scale: 99 }, rect, W, H).scale, MAX_SCALE);
  const v = clampView({ scale: 2, cx: 0, cy: 1 }, rect, W, H); // window is half the picture
  assert.equal(v.cx, 0.25);
  assert.equal(v.cy, 0.75);
  assert.deepEqual(clampView({ scale: 'x', cx: NaN }, rect, W, H), FIT_VIEW);
});

test('same normalized view maps to the same picture point at the centre on screens of different size', () => {
  for (const [W, H] of [[390 / 2, 110], [1920, 1080], [1000, 1000]]) {
    const rect = contentRect(W, H, 1600, 900);
    const view = clampView({ scale: 3, cx: 0.3, cy: 0.6 }, rect, W, H);
    const t = viewToTransform(view, rect, W, H);
    // the picture point (cx,cy) after transform must land on the box centre
    const px = rect.x0 + view.cx * rect.w, py = rect.y0 + view.cy * rect.h;
    assert.ok(Math.abs(t.scale * px + t.tx - W / 2) < 1e-6);
    assert.ok(Math.abs(t.scale * py + t.ty - H / 2) < 1e-6);
  }
  assert.equal(transformCss({ scale: 1, tx: 0, ty: 0 }), '');
  assert.equal(isFit({ scale: 1 }), true);
  assert.equal(isFit({ scale: 1.5 }), false);
});
