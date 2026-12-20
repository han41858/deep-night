import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canOpenSavedTabGroup, composeTabGroup, openSavedTabGroup } from '../src/component/savedTabGroup/model.mjs';

const first = 'https://example.com/first';
const second = 'https://example.com/second';
const third = 'https://example.com/third';
const fourth = 'https://example.com/fourth';
const fifth = 'https://example.com/fifth';
const reuse = { reuseCurrentTab: true };

function mockBrowser({ failCreate, failSplit, failUpdate } = {}) {
  const calls = [];
  let nextTabId = 20;
  let splitCount = 0;
  const browser = {
    tabs: {
      getCurrent: async () => ({ id: 10, windowId: 1, index: 2 }),
      create: async options => {
        calls.push(['create', options]);
        if (options.url === failCreate) throw new Error('create failed');
        return { id: nextTabId++, index: options.index ?? 3 };
      },
      createSplit: async ids => {
        calls.push(['split', ids]);
        if (++splitCount === failSplit) throw new Error('split failed');
      },
      update: async (id, options) => {
        calls.push(['update', id, options]);
        if (failUpdate) throw new Error('update failed');
      },
      remove: async id => {
        calls.push(['remove', id]);
      }
    },
    windows: {
      create: async options => {
        calls.push(['newWindow', options]);
        return { id: 2, tabs: [{ id: 30, index: 0 }] };
      },
      remove: async id => {
        calls.push(['removeWindow', id]);
      }
    }
  };
  return { browser, calls };
}

const create = (url, index, windowId = 1) => [
  'create',
  { url, windowId, active: false, ...(index === undefined ? {} : { index }) }
];
const navigate = ['update', 10, { url: first }];

 test('reusing the current tab for one link creates no tabs', async () => {
  const { browser, calls } = mockBrowser();
  await openSavedTabGroup(browser, composeTabGroup('Saved', [[first]]), reuse);
  assert.deepEqual(calls, [navigate]);
});

test('reusing the current tab creates only the remaining links in order', async () => {
  const { browser, calls } = mockBrowser();
  await openSavedTabGroup(browser, composeTabGroup('Saved', [[first], [second], [third]]), reuse);
  assert.deepEqual(calls, [create(second, 3), create(third, 4), navigate]);
});

test('the current tab joins the first split and navigation waits for all splits', async () => {
  const { browser, calls } = mockBrowser();
  const saved = composeTabGroup('Saved', [[first, second], [third], [fourth, fifth]]);
  await openSavedTabGroup(browser, saved, reuse);
  assert.deepEqual(calls, [
    create(second, 3),
    create(third, 4),
    create(fourth, 5),
    create(fifth, 6),
    ['split', [10, 20]],
    ['split', [22, 23]],
    navigate
  ]);
});

test('opening in new tabs or a new window does not navigate the current tab', async () => {
  const saved = composeTabGroup('Saved', [[first], [second]]);
  const sameWindow = mockBrowser();
  await openSavedTabGroup(sameWindow.browser, saved, { reuseCurrentTab: false });
  assert.deepEqual(sameWindow.calls, [create(first), create(second, 4)]);

  const newWindow = mockBrowser();
  await openSavedTabGroup(newWindow.browser, saved, { ...reuse, newWindow: true });
  assert.deepEqual(newWindow.calls, [['newWindow', { url: first }], create(second, 1, 2)]);
});

test('tab creation failure cleans up only created tabs without navigating', async () => {
  const { browser, calls } = mockBrowser({ failCreate: third });
  const saved = composeTabGroup('Saved', [[first, second], [third]]);
  await assert.rejects(openSavedTabGroup(browser, saved, reuse), /create failed/);
  assert.deepEqual(calls, [create(second, 3), create(third, 4), ['remove', 20]]);
});

test('split failure cleans up created tabs even after the first split succeeds', async () => {
  const { browser, calls } = mockBrowser({ failSplit: 2 });
  const saved = composeTabGroup('Saved', [[first, second], [third, fourth]]);
  await assert.rejects(openSavedTabGroup(browser, saved, reuse), /split failed/);
  assert.deepEqual(calls, [
    create(second, 3),
    create(third, 4),
    create(fourth, 5),
    ['split', [10, 20]],
    ['split', [21, 22]],
    ['remove', 20],
    ['remove', 21],
    ['remove', 22]
  ]);
});

test('navigation failure cleans up created tabs without closing the current tab', async () => {
  const { browser, calls } = mockBrowser({ failUpdate: true });
  const saved = composeTabGroup('Saved', [[first], [second]]);
  await assert.rejects(openSavedTabGroup(browser, saved, reuse), /update failed/);
  assert.deepEqual(calls, [create(second, 3), navigate, ['remove', 20]]);
});

test('only the reuse path requires the tab update API', async () => {
  const { browser, calls } = mockBrowser();
  delete browser.tabs.update;
  const saved = composeTabGroup('Saved', [[first]]);
  assert.equal(canOpenSavedTabGroup(browser, saved, reuse), false);
  assert.equal(canOpenSavedTabGroup(browser, saved), true);
  assert.equal(canOpenSavedTabGroup(browser, saved, { ...reuse, newWindow: true }), true);
  await assert.rejects(openSavedTabGroup(browser, saved, reuse), /Cannot restore saved group/);
  assert.deepEqual(calls, []);
});

test('foreground restore activates only the first new tab after the split', async () => {
  const { browser, calls } = mockBrowser();
  const saved = composeTabGroup('Saved', [[first, second], [third]]);
  await openSavedTabGroup(browser, saved, { activateFirst: true });
  assert.deepEqual(calls, [
    create(first), create(second, 4), create(third, 5),
    ['split', [20, 21]], ['update', 20, { active: true }]
  ]);
});

test('foreground restore requires update support and cleans up on activation failure', async () => {
  const saved = composeTabGroup('Saved', [[first, second]]);
  const options = { activateFirst: true };
  const unsupported = mockBrowser();
  delete unsupported.browser.tabs.update;
  assert.equal(canOpenSavedTabGroup(unsupported.browser, saved, options), false);
  await assert.rejects(openSavedTabGroup(unsupported.browser, saved, options), /Cannot restore/);
  assert.deepEqual(unsupported.calls, []);

  const { browser, calls } = mockBrowser({ failUpdate: true });
  await assert.rejects(openSavedTabGroup(browser, saved, options), /update failed/);
  assert.deepEqual(calls, [
    create(first), create(second, 4), ['split', [20, 21]],
    ['update', 20, { active: true }], ['remove', 20], ['remove', 21]
  ]);
});
