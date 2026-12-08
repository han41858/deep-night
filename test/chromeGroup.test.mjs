import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canOpenChromeGroup, canOpenChromeSplit, openChromeGroup, openChromeSplit } from '../src/component/groupArea/chromeGroup.mjs';
import { canSaveTabGroup, captureTabGroup, composeTabGroup, openSavedTabGroup, snapshotTabGroup } from '../src/component/savedTabGroup/model.mjs';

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

function splitGroupFixture() {
  const ids = [1765000000001, 1765000000002, 1765000000003, 1765000000004, 1765000000005, 1765000000006];
  const [first, second, third, fourth, fifth, sixth] = ids.map(timestamp =>
    Object.freeze({ timestamp, url: `https://example.com/${timestamp}` }));
  return Object.freeze({
    name: Object.freeze({ text: 'Splits' }),
    items: Object.freeze([first, second, third, fourth, fifth, sixth]),
    splitPairs: Object.freeze({
      [fourth.timestamp]: String(first.timestamp),
      [fifth.timestamp]: String(third.timestamp)
    })
  });
}

test('opens several pairs adjacent in saved left-right order and keeps other tabs in relative order', async () => {
  const { browser, calls } = chromeFixture();
  const group = splitGroupFixture();
  browser.tabs.createSplit = async ids => { calls.push(['split', ids]); };
  delete browser.tabGroups;
  assert.equal(canOpenChromeSplit(browser), true);
  await openChromeSplit(browser, group);
  const creates = calls.filter(([action]) => action === 'create').map(([, options]) => options);
  assert.deepEqual(creates.map(({ url }) => url), [3, 0, 1, 4, 2, 5].map(index => group.items[index].url));
  assert.deepEqual(creates.map(({ index }) => index), [undefined, 4, 5, 6, 7, 8]);
  assert.ok(creates.every(({ windowId, active }) => windowId === 9 && active === false));
  assert.deepEqual(calls.slice(6), [['split', [40, 41]], ['split', [43, 44]]]);
});

test('opens all tabs in one named group with multiple split pairs', async () => {
  const { browser, calls } = chromeFixture();
  browser.tabs.createSplit = async ids => { calls.push(['split', ids]); };
  await openChromeSplit(browser, splitGroupFixture(), { grouped: true });
  assert.deepEqual(calls.slice(6), [
    ['group', { tabIds: [40, 41, 42, 43, 44, 45], createProperties: { windowId: 9 } }],
    ['title', 20, { title: 'Splits' }],
    ['split', [40, 41]],
    ['split', [43, 44]]
  ]);
});

test('groups all tabs before pairing and rolls back only its own tabs if a split fails', async () => {
  const { browser, calls } = chromeFixture();
  const group = splitGroupFixture();
  browser.tabs.createSplit = async ids => {
    calls.push(['split', ids]);
    if (ids.includes(43)) throw new Error('Split unavailable');
  };
  await assert.rejects(openChromeSplit(browser, group, { grouped: true }), /Split unavailable/);
  assert.deepEqual(calls.slice(6), [
    ['group', { tabIds: [40, 41, 42, 43, 44, 45], createProperties: { windowId: 9 } }],
    ['title', 20, { title: 'Splits' }],
    ['split', [40, 41]],
    ['split', [43, 44]],
    ...[40, 41, 42, 43, 44, 45].map(id => ['remove', id])
  ]);
});

test('split actions do nothing when the API or a valid pair is unavailable', async () => {
  const { browser, calls } = chromeFixture();
  const group = splitGroupFixture();
  assert.equal(canOpenChromeSplit(browser), false);
  await openChromeSplit(browser, group);
  browser.tabs.createSplit = async ids => { calls.push(['split', ids]); };
  await openChromeSplit(browser, { ...group, splitPairs: { 99: '100' } });
  delete browser.tabGroups;
  await openChromeSplit(browser, group, { grouped: true });
  assert.deepEqual(calls, []);
});

test('a saved Chrome group reopens as plain tabs in tab strip order with the left and right side of every split', async () => {
  const { browser, calls } = chromeFixture();
  browser.tabs.createSplit = async ids => { calls.push(['split', ids]); };
  browser.tabs.query = async () => [];
  browser.tabGroups.query = async () => [];
  browser.permissions = { request: async () => true, remove: async () => true };
  assert.equal(canSaveTabGroup(browser), true);
  assert.equal(canSaveTabGroup(undefined), false);

  const tabs = [
    { index: 7, url: 'https://example.com/right', splitViewId: 9 },
    { index: 8, url: 'https://example.com/alone', splitViewId: -1 },
    { index: 9, url: 'https://example.com/second-left', splitViewId: 12 },
    { index: 10, url: 'https://example.com/second-right', splitViewId: 12 },
    { index: 6, url: 'https://example.com/left', splitViewId: 9 }
  ];
  const snapshot = snapshotTabGroup('Research', tabs);
  assert.deepEqual(snapshot.units.map(unit => unit.length), [2, 1, 2]);
  await openSavedTabGroup(browser, JSON.parse(JSON.stringify(snapshot)));
  assert.deepEqual(calls.filter(([type]) => type === 'create').map(([, options]) => options.url),
    [tabs[4], tabs[0], tabs[1], tabs[2], tabs[3]].map(tab => tab.url));
  assert.ok(calls.slice(0, 5).every(([, options]) => options.windowId === 9 && options.active === false));
  // No Chrome tab group is created: Chrome would keep a saved copy of it after every open.
  assert.deepEqual(calls.slice(5), [
    ['split', [40, 41]],
    ['split', [43, 44]]
  ]);
});

test('a saved group opens without the tab group API and rolls back its own tabs if a split fails', async () => {
  const { browser, calls } = chromeFixture();
  delete browser.tabs.group;
  delete browser.tabGroups;
  const single = { title: 'Solo', units: [[{ url: 'https://example.com/a' }], [{ url: 'https://example.com/b' }]] };
  await openSavedTabGroup(browser, single);
  assert.deepEqual(calls.map(([type, options]) => [type, options.url]),
    [['create', 'https://example.com/a'], ['create', 'https://example.com/b']]);

  calls.length = 0;
  const paired = { title: 'Pair', units: [[{ url: 'https://example.com/a' }, { url: 'https://example.com/b' }]] };
  await assert.rejects(openSavedTabGroup(browser, paired), /Cannot restore/);
  await assert.rejects(openSavedTabGroup({ tabs: { create: browser.tabs.create } }, single), /Cannot restore/);
  assert.deepEqual(calls, []);

  browser.tabs.createSplit = async () => { throw new Error('Split unavailable'); };
  await assert.rejects(openSavedTabGroup(browser, paired), /Split unavailable/);
  assert.deepEqual(calls.slice(2), [['remove', 42], ['remove', 43]]);
});

test('a manually composed group validates URLs and restores ordered split pairs without tab read permission', async () => {
  const { browser, calls } = chromeFixture();
  let permissionRequests = 0;
  browser.permissions = { request: async () => { permissionRequests++; return true; } };
  browser.tabs.createSplit = async ids => { calls.push(['split', ids]); };
  const urls = ['left', 'right', 'single', 'second-left', 'second-right'].map(path => 'https://example.com/' + path);
  const snapshot = composeTabGroup('  Work  ', [[urls[0], urls[1]], [urls[2]], [urls[3], ' ' + urls[4]]]);
  assert.equal(snapshot.title, 'Work');
  assert.equal(composeTabGroup('Work', []), null);
  assert.equal(composeTabGroup('Work', [['']]), null);
  assert.equal(composeTabGroup('Work', [[urls[0], 'file:///tmp/page']]), null);

  await openSavedTabGroup(browser, JSON.parse(JSON.stringify(snapshot)));
  assert.equal(permissionRequests, 0);
  assert.deepEqual(calls.filter(([kind]) => kind === 'create').map(([, options]) => options.url), urls);
  assert.deepEqual(calls.filter(([kind]) => kind === 'split'), [['split', [40, 41]], ['split', [43, 44]]]);
});

test('saved groups reject inaccessible URLs, missing split metadata, and incomplete pairs before opening tabs', async () => {
  const { browser, calls } = chromeFixture();
  const first = { index: 2, url: 'https://example.com/', splitViewId: 3 };
  const second = { index: 3, url: 'https://example.org/', splitViewId: 3 };
  assert.throws(() => snapshotTabGroup('Group', [first]), /incomplete split pair/);
  assert.throws(() => snapshotTabGroup('Group', [{ index: 2, url: first.url }]), /layout is unavailable/);
  assert.throws(() => snapshotTabGroup('Group', [first, { ...second, url: 'chrome://settings' }]), /web address/);
  await assert.rejects(openSavedTabGroup(browser, snapshotTabGroup('Group', [first, second])), /Cannot restore/);
  await assert.rejects(openSavedTabGroup(browser, { title: 'Group', units: [[{ url: 'javascript:void(0)' }]] }), /invalid/);
  assert.deepEqual(calls, []);
});

test('capture reads only the selected group, preserves its empty title, and releases tab access', async () => {
  const { browser, calls } = chromeFixture();
  const permission = { permissions: ['tabs'] };
  browser.permissions = {
    request: async value => { calls.push(['request', value]); return true; },
    remove: async value => { calls.push(['removePermission', value]); return true; }
  };
  browser.tabs.query = async query => {
    calls.push(['query', query]);
    return [{ index: 4, url: '', pendingUrl: 'https://example.com/loading', splitViewId: -1 }];
  };
  const group = { id: 8, windowId: 9 };
  const snapshot = await captureTabGroup(browser, group);
  assert.deepEqual(snapshot, { title: '', units: [[{ url: 'https://example.com/loading' }]] });
  assert.deepEqual(calls, [
    ['request', permission],
    ['query', { windowId: 9, groupId: 8 }],
    ['removePermission', permission]
  ]);
  await openSavedTabGroup(browser, snapshot);
  assert.deepEqual(calls.at(-1), ['create', { url: 'https://example.com/loading', windowId: 9, active: false }]);

  browser.tabs.query = async () => { throw new Error('Group closed'); };
  await assert.rejects(captureTabGroup(browser, group), /Group closed/);
  assert.deepEqual(calls.at(-1), ['removePermission', permission]);

  calls.length = 0;
  browser.permissions.request = async () => false;
  assert.equal(await captureTabGroup(browser, group), null);
  assert.deepEqual(calls, []);
});
