import assert from 'node:assert/strict';
import { test } from 'node:test';
import { savedGroupClickOptions } from '../src/component/bookmarkTile/savedGroupClick.mjs';

const click = (properties = {}) => ({ type: 'click', button: 0, ...properties });

test('plain clicks preserve the settings and platform modifiers choose explicit options', () => {
  for (const isMac of [false, true]) {
    const modifier = isMac ? 'metaKey' : 'ctrlKey';
    assert.deepEqual(savedGroupClickOptions(click(), isMac), {});
    assert.deepEqual(savedGroupClickOptions(click({ shiftKey: true }), isMac), { newWindow: true });
    assert.deepEqual(savedGroupClickOptions(click({ [modifier]: true }), isMac),
      { reuseCurrentTab: false, activateFirst: false });
    assert.deepEqual(savedGroupClickOptions(click({ [modifier]: true, shiftKey: true }), isMac),
      { reuseCurrentTab: false, activateFirst: true });
  }
});

test('only auxclick handles the middle button and context gestures are left to Chrome', () => {
  assert.equal(savedGroupClickOptions(click({ button: 1 }), false), null);
  assert.deepEqual(savedGroupClickOptions(click({ type: 'auxclick', button: 1 }), false),
    { reuseCurrentTab: false });
  assert.equal(savedGroupClickOptions(click({ type: 'auxclick', button: 2 }), false), null);
  assert.equal(savedGroupClickOptions(click({ ctrlKey: true }), true), null);
  assert.equal(savedGroupClickOptions(click({ defaultPrevented: true }), false), null);
});
