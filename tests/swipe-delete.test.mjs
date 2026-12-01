import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SWIPE_ACTION_WIDTH,
  SWIPE_OPEN_THRESHOLD,
  detectGestureAxis,
  computeSwipeOffset,
  shouldSnapOpen,
} from '../docs/js/swipe-delete.js';

test('detectGestureAxis locks horizontal swipes while protecting vertical scrolling', () => {
  assert.equal(detectGestureAxis(3, 2), null); // too small
  assert.equal(detectGestureAxis(-24, 5), 'horizontal');
  assert.equal(detectGestureAxis(20, 4), 'horizontal');
  assert.equal(detectGestureAxis(-10, 30), 'vertical');
  assert.equal(detectGestureAxis(14, 15), 'vertical'); // diagonal favors scroll
});

test('computeSwipeOffset clamps smoothly with rubber-band resistance', () => {
  // Dragging left from closed
  assert.equal(computeSwipeOffset(-60, false), -60);
  // Over-dragging past confirmation stop applies resistance (never runs away off-screen)
  const over = computeSwipeOffset(-300, false);
  assert.ok(over < -SWIPE_ACTION_WIDTH && over >= -SWIPE_ACTION_WIDTH - 28);

  // Dragging right from closed only gives gentle bounce
  const bounce = computeSwipeOffset(100, false);
  assert.ok(bounce >= 0 && bounce <= 18);

  // Dragging right from open moves smoothly back toward 0
  assert.equal(computeSwipeOffset(80, true), -(SWIPE_ACTION_WIDTH - 80));
});

test('shouldSnapOpen stops cleanly at confirmation button or closes reliably', () => {
  // From closed: shallow drag snaps back closed (prevents accidental opens)
  assert.equal(shouldSnapOpen(-20, false, 0), false);
  // Drag past threshold stops open at confirmation button
  assert.equal(shouldSnapOpen(-SWIPE_OPEN_THRESHOLD - 5, false, 0), true);
  // Fast flick left opens
  assert.equal(shouldSnapOpen(-15, false, -0.7), true);
  // Fast flick right closes
  assert.equal(shouldSnapOpen(-120, true, 0.7), false);
  // From open: small nudge keeps open; larger pull right closes
  assert.equal(shouldSnapOpen(-SWIPE_ACTION_WIDTH + 10, true, 0), true);
  assert.equal(shouldSnapOpen(-40, true, 0), false);
});
