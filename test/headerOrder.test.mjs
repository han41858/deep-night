import assert from 'node:assert/strict';
import test from 'node:test';
import { moveVisibleHeaderItem, visibleHeaderOrder } from '../src/component/header/order.mjs';

test('visible header order leaves legacy entries in stored order', () => {
  const order = Object.freeze(['greeting', 'search', 'transitional', 'clock', 'date']);
  assert.deepEqual(visibleHeaderOrder(order), ['search', 'clock', 'date']);
  assert.deepEqual(visibleHeaderOrder(order, true), ['search', 'date']);
  assert.deepEqual(visibleHeaderOrder(['greeting', 'transitional']), []);
  assert.deepEqual(order, ['greeting', 'search', 'transitional', 'clock', 'date']);
});

test('dragging visible header items preserves hidden entries and a combined clock', () => {
  const order = Object.freeze(['search', 'greeting', 'clock', 'transitional', 'date', 'toolbar']);
  assert.deepEqual(moveVisibleHeaderItem(order, 0, 2),
    ['clock', 'greeting', 'date', 'transitional', 'search', 'toolbar']);
  assert.deepEqual(moveVisibleHeaderItem(order, 0, 2, true),
    ['date', 'greeting', 'clock', 'transitional', 'toolbar', 'search']);
  assert.strictEqual(moveVisibleHeaderItem(order, 0, 3, true), order);
});
