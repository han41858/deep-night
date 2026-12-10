import assert from 'node:assert/strict';
import test from 'node:test';
import { canMoveToReorderSlot, getReorderSlot } from '../src/utility/reorderSlot.mjs';

test('a stationary pointer cannot reverse a group swap across its original midpoint', () => {
  const slots = [80, 160];
  assert.equal(canMoveToReorderSlot(slots, 0, 1, 84), true);
  assert.equal(canMoveToReorderSlot(slots, 1, 0, 84), false);
  assert.equal(canMoveToReorderSlot(slots, 1, 0, 78), false);
  assert.equal(canMoveToReorderSlot(slots, 1, 0, 76), true);
  assert.equal(canMoveToReorderSlot(slots, 0, 1, 76), false);
});

test('moving across short and tall groups uses the destination slot boundary', () => {
  const slots = [70, 300];
  assert.equal(canMoveToReorderSlot(slots, 0, 2, 100), false);
  assert.equal(canMoveToReorderSlot(slots, 0, 2, 304), true);
  assert.equal(canMoveToReorderSlot(slots, 2, 0, 236), false);
  assert.equal(canMoveToReorderSlot(slots, 2, 0, 66), true);
  assert.equal(canMoveToReorderSlot(slots, 2, 2, 340), false);
});

test('group center selects the furthest crossed slot while keeping the midpoint margin', () => {
  const slots = [80, 160, 240];
  assert.equal(getReorderSlot(slots, 0, 161), 1);
  assert.equal(getReorderSlot(slots, 0, 245), 3);
  assert.equal(getReorderSlot(slots, 3, 241), 3);
  assert.equal(getReorderSlot(slots, 3, 78), 1);
  assert.equal(getReorderSlot(slots, 3, 75), 0);
  assert.equal(getReorderSlot([], 0, 100), 0);
});
