import assert from 'node:assert/strict';
import test from 'node:test';
import { displayRefresh, nextDisplayDelay } from '../src/component/header/refresh.mjs';

test('clock work aligns with second, minute, hour, and local date boundaries', () => {
  const instant = new Date(2027, 0, 2, 23, 59, 58, 750);
  assert.equal(nextDisplayDelay(instant, 'second'), 250);
  assert.equal(nextDisplayDelay(instant, 'minute'), 1250);
  assert.equal(nextDisplayDelay(instant, 'hour'), 1250);
  assert.equal(nextDisplayDelay(instant, 'day'), 1250);
  assert.equal(nextDisplayDelay(new Date(2027, 0, 2, 13, 0), 'day'), 11 * 60 * 60 * 1000);
});

test('visibility, focus, settings refresh and disposal maintain one live schedule', () => {
  const page = Object.assign(new EventTarget(), { hidden: false });
  const events = new EventTarget();
  let instant = new Date(2027, 0, 2, 10, 20, 18, 250);
  let ticks = 0;
  let id = 0;
  let precision = 'minute';
  const pending = new Map();
  const clock = displayRefresh(() => { ticks++; }, () => precision, true, {
    page, events, now: () => instant,
    schedule: (action, delay) => { pending.set(++id, { action, delay }); return id; },
    cancel: timer => pending.delete(timer)
  });
  const delay = () => [...pending.values()].map(timer => timer.delay);
  clock.refresh();
  assert.deepEqual(delay(), [41750]);
  page.hidden = true;
  page.dispatchEvent(new Event('visibilitychange'));
  assert.deepEqual(delay(), []);
  events.dispatchEvent(new Event('focus'));
  assert.equal(ticks, 1);
  page.hidden = false;
  instant = new Date(2027, 0, 2, 15, 12, 30, 500);
  page.dispatchEvent(new Event('visibilitychange'));
  assert.deepEqual(delay(), [29500]);
  precision = 'second';
  clock.refresh();
  assert.deepEqual(delay(), [500]);
  const [{ action }] = pending.values();
  action();
  assert.equal(ticks, 4);
  assert.equal(pending.size, 1);
  clock.dispose();
  events.dispatchEvent(new Event('pageshow'));
  clock.refresh();
  assert.equal(ticks, 4);
  assert.deepEqual(delay(), []);
});
