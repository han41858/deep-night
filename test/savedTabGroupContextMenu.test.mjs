import assert from 'node:assert/strict';
import test from 'node:test';
import { bindBookmarkContextMenu } from '../src/component/groupArea/contextMenu.mjs';
import { canOpenSavedTabGroup, openSavedTabGroup } from '../src/component/savedTabGroup/model.mjs';

const urls = ['https://a.example/', 'https://b.example/', 'https://c.example/'];
const snapshot = {
  title: 'Saved',
  units: [[{ url: urls[0] }, { url: urls[1] }], [{ url: urls[2] }]]
};
const newWindow = { newWindow: true };
const labels = { open: 'Open', newWindow: 'Open in new window', edit: 'Edit' };

function createTile(browser, actions) {
  const document = new EventTarget();
  document.documentElement = { clientWidth: 800, clientHeight: 600 };
  document.defaultView = new EventTarget();
  document.body = { appendChild: node => { document.menu = node; } };
  document.createElement = () => {
    const node = new EventTarget();
    node.children = [];
    node.style = {};
    node.setAttribute = () => {};
    node.appendChild = child => { node.children.push(child); };
    node.focus = () => { document.activeElement = node; };
    node.remove = () => { delete document.menu; };
    return node;
  };
  const tile = new EventTarget();
  tile.ownerDocument = document;
  bindBookmarkContextMenu(tile, {
    getLink: () => ({ url: urls[0], savedTabGroup: snapshot }),
    labels,
    edit: actions.edit,
    savedTabGroupActions: {
      canOpen: (value, options) => canOpenSavedTabGroup(browser, value, options),
      open: actions.open
    }
  });
  return () => {
    const event = new Event('contextmenu', { cancelable: true });
    Object.assign(event, { clientX: 15, clientY: 20 });
    tile.dispatchEvent(event);
    assert.equal(event.defaultPrevented, true);
    return document.menu.children;
  };
}

function mockChrome({ failSplit = false } = {}) {
  const calls = [];
  const splitError = new Error('Split failed');
  let index = 0;
  const browser = {
    tabs: {
      async getCurrent() {
        calls.push(['getCurrent']);
        return { windowId: 9 };
      },
      async create(options) {
        calls.push(['tab', options]);
        index++;
        return { id: 50 + index, index };
      },
      async createSplit(ids) {
        calls.push(['split', ids]);
        if (failSplit) throw splitError;
      },
      async remove(id) {
        calls.push(['removeTab', id]);
      }
    },
    windows: {
      async create(options) {
        calls.push(['window', options]);
        return { id: 21, tabs: [{ id: 50, index: 0 }] };
      },
      async remove(id) {
        calls.push(['removeWindow', id]);
      }
    }
  };
  return { browser, calls, splitError };
}

function click(button) {
  button.dispatchEvent(new Event('click'));
}

test('saved tile menu dispatches open, new-window and edit to the supplied callbacks', () => {
  const { browser } = mockChrome();
  const calls = [];
  const menu = createTile(browser, {
    open: options => calls.push(['open', options]),
    edit: () => calls.push(['edit'])
  });
  assert.deepEqual(menu().map(item => item.textContent), Object.values(labels));
  click(menu()[0]);
  click(menu()[1]);
  click(menu()[2]);
  assert.deepEqual(calls, [['open', undefined], ['open', newWindow], ['edit']]);
});

test('saved tile hides unavailable restore modes but keeps edit usable', () => {
  const { browser } = mockChrome();
  const calls = [];
  const menu = createTile(browser, {
    open: () => calls.push('open'),
    edit: () => calls.push('edit')
  });
  delete browser.windows.remove;
  const items = menu();
  assert.deepEqual(items.map(item => item.textContent), [labels.open, labels.edit]);
  click(items[0]);

  delete browser.tabs.createSplit;
  const editOnly = menu();
  assert.deepEqual(editOnly.map(item => item.textContent), [labels.edit]);
  click(editOnly[0]);
  assert.deepEqual(calls, ['open', 'edit']);
});

test('new-window restore uses its returned ID and preserves order and split pairs without accessing the current tab', async () => {
  const { browser, calls } = mockChrome();
  delete browser.tabs.getCurrent;
  delete browser.tabs.remove;
  assert.equal(canOpenSavedTabGroup(browser, snapshot), false);
  assert.equal(canOpenSavedTabGroup(browser, snapshot, newWindow), true);
  await openSavedTabGroup(browser, snapshot, newWindow);
  assert.deepEqual(calls, [
    ['window', { url: urls[0] }],
    ['tab', { url: urls[1], windowId: 21, active: false, index: 1 }],
    ['tab', { url: urls[2], windowId: 21, active: false, index: 2 }],
    ['split', [50, 51]]
  ]);
});

test('new-window restore rechecks window and split APIs before creating resources', async () => {
  for (const [namespace, method] of [['windows', 'create'], ['windows', 'remove'], ['tabs', 'createSplit']]) {
    const { browser, calls } = mockChrome();
    assert.equal(canOpenSavedTabGroup(browser, snapshot, newWindow), true);
    delete browser[namespace][method];
    assert.equal(canOpenSavedTabGroup(browser, snapshot, newWindow), false);
    await assert.rejects(openSavedTabGroup(browser, snapshot, newWindow), /Cannot restore/);
    assert.deepEqual(calls, []);
  }

  const { browser } = mockChrome();
  delete browser.tabs.createSplit;
  const withoutSplits = { ...snapshot, units: [[{ url: urls[0] }]] };
  assert.equal(canOpenSavedTabGroup(browser, withoutSplits, newWindow), true);
  await openSavedTabGroup(browser, withoutSplits, newWindow);
});

test('a split failure closes only the newly created window and propagates the error', async () => {
  const { browser, calls, splitError } = mockChrome({ failSplit: true });
  await assert.rejects(openSavedTabGroup(browser, snapshot, newWindow), error => error === splitError);
  assert.deepEqual(calls.map(([operation]) => operation), ['window', 'tab', 'tab', 'split', 'removeWindow']);
  assert.deepEqual(calls.at(-1), ['removeWindow', 21]);
});

test('a tab creation failure partway through restore closes the new window before applying splits', async () => {
  const { browser, calls } = mockChrome();
  const create = browser.tabs.create;
  browser.tabs.create = async options => {
    if (options.url === urls[2]) throw new Error('Tab creation failed');
    return create(options);
  };
  await assert.rejects(openSavedTabGroup(browser, snapshot, newWindow), /Tab creation failed/);
  assert.deepEqual(calls, [
    ['window', { url: urls[0] }],
    ['tab', { url: urls[1], windowId: 21, active: false, index: 1 }],
    ['removeWindow', 21]
  ]);
});

test('current-window restore still creates ordered, ungrouped tabs and applies splits', async () => {
  const { browser, calls } = mockChrome();
  await openSavedTabGroup(browser, snapshot);
  assert.deepEqual(calls, [
    ['getCurrent'],
    ['tab', { url: urls[0], windowId: 9, active: false }],
    ['tab', { url: urls[1], windowId: 9, active: false, index: 2 }],
    ['tab', { url: urls[2], windowId: 9, active: false, index: 3 }],
    ['split', [51, 52]]
  ]);
});
