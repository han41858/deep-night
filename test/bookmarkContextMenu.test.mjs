import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bindBookmarkContextMenu } from '../src/component/groupArea/contextMenu.mjs';

class Element extends EventTarget {
  constructor(tag, document) {
    super();
    this.tag = tag;
    this.ownerDocument = document;
    this.children = [];
    this.attributes = new Map();
    this.className = '';
    this.style = {};
    this.offsetWidth = 100;
    this.offsetHeight = 60;
  }

  setAttribute(name, value) {
    this.attributes.set(name, value);
  }

  appendChild(child) {
    this.children.push(child);
    child.parent = this;
    return child;
  }

  contains(node) {
    return this === node || this.children.some(child => child.contains(node));
  }

  closest(selector) {
    const matches = selector.split(', ').some(part => {
      if (part.startsWith('.')) {
        return this.className.split(' ').includes(part.slice(1));
      }
      if (part.startsWith('[')) {
        const [, name, value] = /^\[([^=]+)="([^"]+)"\]$/.exec(part);
        return this.attributes.get(name) === value;
      }
      return this.tag === part;
    });
    return matches ? this : this.parent?.closest(selector);
  }

  focus() {
    this.ownerDocument.activeElement = this;
  }

  get isConnected() {
    return this.ownerDocument.body.contains(this);
  }

  remove() {
    const siblings = this.parent.children;
    siblings.splice(siblings.indexOf(this), 1);
    this.parent = null;
  }
}

const address = 'https://example.test/path';
const labels = { open: 'Open', newWindow: 'Open in new window', edit: 'Edit' };

const setup = ({ preview = false, link = { url: `  ${address}  ` }, extension = false } = {}) => {
  const calls = [];
  const document = new EventTarget();
  const view = new EventTarget();
  document.defaultView = view;
  document.documentElement = { clientWidth: 200, clientHeight: 120 };
  document.createElement = tag => new Element(tag, document);
  document.body = document.createElement('body');
  view.location = { assign: url => calls.push(['assign', url]) };
  view.open = (...args) => {
    calls.push(['open', ...args]);
    return null;
  };
  if (extension) {
    view.chrome = { windows: { create: options => calls.push(['create', options]) } };
  }

  const tile = document.body.appendChild(document.createElement('div'));
  const anchor = tile.appendChild(document.createElement('a'));
  const settings = { newTab: false, link };
  bindBookmarkContextMenu(tile, {
    preview,
    getLink: () => settings.link,
    opensInNewTab: () => settings.newTab,
    labels,
    edit: () => calls.push(['edit'])
  });

  const contextMenu = (target = anchor, receiver = tile, alreadyCancelled = false) => {
    const event = new Event('contextmenu', { bubbles: true, cancelable: true });
    // Dispatch at the bound listener with the original descendant as the event target.
    Object.defineProperties(event, {
      target: { value: target },
      clientX: { value: 195 },
      clientY: { value: 118 }
    });
    if (alreadyCancelled) {
      event.preventDefault();
    }
    receiver.dispatchEvent(event);
    return event;
  };

  const menu = () => document.body.children.find(child => child.attributes.get('role') === 'menu');
  const select = index => menu().children[index].dispatchEvent(new Event('click'));
  return { document, tile, anchor, settings, calls, contextMenu, menu, select };
};

test('a right-click inside the link opens a clamped menu and Escape restores focus', () => {
  const { document, anchor, calls, contextMenu, menu } = setup();
  const text = anchor.appendChild(document.createElement('span'));
  anchor.focus();

  const event = contextMenu(text);
  assert.equal(event.defaultPrevented, true);
  assert.equal(event.cancelBubble, true);
  const popup = menu();
  assert.deepEqual(popup.children.map(item => item.textContent), Object.values(labels));
  assert.equal(popup.style.left, '100px');
  assert.equal(popup.style.top, '60px');
  assert.equal(document.activeElement, popup.children[0]);

  const down = new Event('keydown', { cancelable: true });
  Object.defineProperty(down, 'key', { value: 'ArrowDown' });
  document.dispatchEvent(down);
  assert.equal(document.activeElement, popup.children[1]);

  const escape = new Event('keydown', { cancelable: true });
  Object.defineProperty(escape, 'key', { value: 'Escape' });
  document.dispatchEvent(escape);
  assert.equal(escape.defaultPrevented, true);
  assert.equal(menu(), undefined);
  assert.equal(document.activeElement, anchor);
  assert.deepEqual(calls, []);
});

test('Open uses the current URL and current-tab/new-tab preference at selection time', () => {
  const { calls, contextMenu, menu, select, settings } = setup();
  contextMenu();
  select(0);
  assert.equal(menu(), undefined);
  assert.deepEqual(calls, [['assign', address]]);

  contextMenu();
  settings.newTab = true;
  settings.link = { url: 'https://example.test/updated' };
  select(0);
  assert.deepEqual(calls, [
    ['assign', address],
    ['open', 'https://example.test/updated', '_blank', 'noopener']
  ]);
});

test('Open in new window uses the Chrome API or requests a web popup without a fallback', () => {
  const extension = setup({ extension: true });
  extension.contextMenu();
  extension.select(1);
  assert.deepEqual(extension.calls, [['create', { url: address }]]);

  const web = setup();
  web.contextMenu();
  web.select(1);
  assert.deepEqual(web.calls, [['open', address, '_blank', 'popup,noopener']]);
});

test('Edit invokes the supplied editor once and only after the menu closes', () => {
  const { calls, contextMenu, menu } = setup();
  contextMenu();
  const edit = menu().children[2];
  edit.dispatchEvent(new Event('click'));
  assert.equal(menu(), undefined);
  edit.dispatchEvent(new Event('click'));
  assert.deepEqual(calls, [['edit']]);
});

test('preview, saved tab group, and unusable URL tiles leave the native menu alone', () => {
  for (const options of [
    { preview: true },
    { link: { url: address, savedTabGroup: {} } },
    { link: {} },
    { link: { url: ' ' } },
    { link: { url: 'https://' } }
  ]) {
    const { contextMenu, menu, calls } = setup(options);
    const event = contextMenu();
    assert.equal(event.defaultPrevented, false);
    assert.equal(event.cancelBubble, false);
    assert.equal(menu(), undefined);
    assert.deepEqual(calls, []);
  }
});

test('tile controls, drag handles, and page background are not intercepted', () => {
  const { contextMenu, document, tile, anchor, menu } = setup();
  const edit = tile.appendChild(document.createElement('button'));
  const icon = edit.appendChild(document.createElement('span'));
  const remove = tile.appendChild(document.createElement('button'));
  anchor.className = 'bookmark-drag-handle';

  for (const target of [icon, remove, anchor]) {
    const event = contextMenu(target);
    assert.equal(event.defaultPrevented, false);
    assert.equal(event.cancelBubble, false);
    assert.equal(menu(), undefined);
  }

  const background = contextMenu(document.body, document.body);
  assert.equal(background.defaultPrevented, false);
  assert.equal(menu(), undefined);

  anchor.className = '';
  const cancelled = contextMenu(anchor, tile, true);
  assert.equal(cancelled.cancelBubble, false);
  assert.equal(menu(), undefined);
});
