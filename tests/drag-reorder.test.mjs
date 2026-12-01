import test from 'node:test';
import assert from 'node:assert/strict';
import { computeDropIndex, computeSiblingShift } from '../docs/js/drag-reorder.js';

test('computeDropIndex resolves top, middle, and bottom drop targets accurately', () => {
  const rects = [
    { top: 100, height: 60 }, // mid 130
    { top: 170, height: 60 }, // mid 200
    { top: 240, height: 60 }, // mid 270
  ];
  assert.equal(computeDropIndex(50, rects, 2), 0);
  assert.equal(computeDropIndex(125, rects, 2), 0);
  assert.equal(computeDropIndex(150, rects, 0), 1);
  assert.equal(computeDropIndex(220, rects, 0), 2);
  assert.equal(computeDropIndex(400, rects, 0), 2);
  assert.equal(computeDropIndex(150, [], 1), 1);
});

test('computeSiblingShift moves intermediate rows cleanly during drag animation', () => {
  // Dragging item 0 down to index 2 -> items 1 and 2 shift UP by -70px
  assert.equal(computeSiblingShift(0, 0, 2, 70), 0);
  assert.equal(computeSiblingShift(1, 0, 2, 70), -70);
  assert.equal(computeSiblingShift(2, 0, 2, 70), -70);
  assert.equal(computeSiblingShift(3, 0, 2, 70), 0);

  // Dragging item 3 up to index 1 -> items 1 and 2 shift DOWN by +70px
  assert.equal(computeSiblingShift(0, 3, 1, 70), 0);
  assert.equal(computeSiblingShift(1, 3, 1, 70), 70);
  assert.equal(computeSiblingShift(2, 3, 1, 70), 70);
  assert.equal(computeSiblingShift(3, 3, 1, 70), 0);
});
