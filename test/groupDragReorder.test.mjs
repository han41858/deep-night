import assert from 'node:assert/strict';
import test from 'node:test';
import { canMoveGroupToSlot } from '../src/component/group/reorder.mjs';

test('a stationary pointer cannot reverse a group swap across its original midpoint', () => {
  const slots = [80, 160];
  assert.equal(canMoveGroupToSlot(slots, 0, 1, 84), true);
  assert.equal(canMoveGroupToSlot(slots, 1, 0, 84), false);
  assert.equal(canMoveGroupToSlot(slots, 1, 0, 78), false);
  assert.equal(canMoveGroupToSlot(slots, 1, 0, 76), true);
  assert.equal(canMoveGroupToSlot(slots, 0, 1, 76), false);
});

test('moving across short and tall groups uses the destination slot boundary', () => {
  const slots = [70, 300];
  assert.equal(canMoveGroupToSlot(slots, 0, 2, 100), false);
  assert.equal(canMoveGroupToSlot(slots, 0, 2, 304), true);
  assert.equal(canMoveGroupToSlot(slots, 2, 0, 236), false);
  assert.equal(canMoveGroupToSlot(slots, 2, 0, 66), true);
  assert.equal(canMoveGroupToSlot(slots, 2, 2, 340), false);
});
