import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canOpenChromeGroup, openChromeGroup } from '../src/component/groupArea/chromeGroup.mjs';

const items = Object.freeze([
  Object.freeze({ url: 'https://example.com/' }),
  Object.freeze({ url: 'https://example.org/' })
]);

function chromeFixture() {
  const calls = [];
  let nextId = 40;
  const browser = {
    tabs: {
      getCurrent: async () => ({ id: 1, windowId: 9 }),
      create: async options => {
        calls.push(['create', options]);
        return { id: nextId++, index: options.index ?? 3 };
      },
      group: async options => {
        calls.push(['group', options]);
        return 20;
      },
      remove: async id => { calls.push(['remove', id]); }
    },
    tabGroups: {
      update: async (id, options) => { calls.push(['title', id, options]); }
    }
  };
  return { browser, calls };
}

test('opens a named group in the source window without replacing the deepNight tab', async () => {
  const { browser, calls } = chromeFixture();
  assert.equal(canOpenChromeGroup(browser), true);
  await openChromeGroup(browser, items, 'Research');
  assert.deepEqual(calls, [
    ['create', { url: items[0].url, windowId: 9, active: false }],
    ['create', { url: items[1].url, windowId: 9, active: false, index: 4 }],
    ['group', { tabIds: [40, 41], createProperties: { windowId: 9 } }],
    ['title', 20, { title: 'Research' }]
  ]);
});

test('skips unavailable and empty groups and rejects a missing source window', async () => {
  const { browser, calls } = chromeFixture();
  assert.equal(canOpenChromeGroup({ tabs: browser.tabs }), false);
  await openChromeGroup(undefined, items, 'Research');
  await openChromeGroup(browser, [], 'Research');
  browser.tabs.getCurrent = async () => undefined;
  await assert.rejects(openChromeGroup(browser, items, 'Research'), /current Chrome window/);
  assert.deepEqual(calls, []);
});

test('cleans up only tabs created by the current attempt after an API failure', async () => {
  const { browser, calls } = chromeFixture();
  browser.tabGroups.update = async () => { throw new Error('Title unavailable'); };
  await assert.rejects(openChromeGroup(browser, items, 'Research'), /Title unavailable/);
  assert.deepEqual(calls.slice(-2), [['remove', 40], ['remove', 41]]);
});

test('a rejected shortcut stops grouping and removes only the tabs already opened', async () => {
  const { browser, calls } = chromeFixture();
  const create = browser.tabs.create;
  browser.tabs.create = async options => {
    if (options.url === items[1].url) throw new Error('URL rejected');
    return create(options);
  };
  await assert.rejects(openChromeGroup(browser, items, 'Research'), /URL rejected/);
  assert.deepEqual(calls, [
    ['create', { url: items[0].url, windowId: 9, active: false }],
    ['remove', 40]
  ]);
});
