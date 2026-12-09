import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { bindGroupContextMenu } from '../src/component/groupArea/contextMenu.mjs';

class Element extends EventTarget {
  constructor(document, selector) {
    super();
    this.ownerDocument = document;
    this.selector = selector;
    this.children = [];
    this.attributes = new Map();
    this.style = {};
    this.offsetWidth = 120;
    this.offsetHeight = 40;
  }

  appendChild(child) {
    child.parent = this;
    this.children.push(child);
  }

  remove() {
    const siblings = this.parent.children;
    siblings.splice(siblings.indexOf(this), 1);
    this.parent = null;
  }

  setAttribute(name, value) {
    this.attributes.set(name, value);
  }

  contains(target) {
    for (let element = target; element; element = element.parent) {
      if (element === this) {
        return true;
      }
    }
    return false;
  }

  closest(selector) {
    const selectors = selector.split(', ');
    for (let element = this; element; element = element.parent) {
      if (selectors.includes(element.selector)) {
        return element;
      }
    }
    return null;
  }

  get isConnected() {
    return this.ownerDocument.body.contains(this);
  }

  focus() {
    this.ownerDocument.activeElement = this;
  }
}

const fixture = (visible = true) => {
  const document = new EventTarget();
  document.defaultView = new EventTarget();
  document.documentElement = { clientWidth: 300, clientHeight: 200 };
  document.createElement = selector => new Element(document, selector);
  document.body = document.createElement('body');

  const append = (parent, selector) => {
    const element = document.createElement(selector);
    parent.appendChild(element);
    return element;
  };

  const group = append(document.body, 'div');
  const header = append(group, 'div');
  const groupBody = append(group, 'div');
  const title = visible ? append(header, 'h1') : null;
  const menu = () => document.body.children.find(element => element.attributes.get('role') === 'menu');
  let calls = 0;

  bindGroupContextMenu(header, {
    isVisible: () => header.contains(title),
    label: '그룹 편집',
    action: () => {
      assert.equal(menu(), undefined);
      calls += 1;
    }
  });

  return { document, header, groupBody, title, menu, append, calls: () => calls };
};

const dispatch = (owner, type, target, properties = {}) => {
  const event = new Event(type, { cancelable: true });
  for (const [name, value] of Object.entries({ target, ...properties })) {
    Object.defineProperty(event, name, { value });
  }
  owner.dispatchEvent(event);
  return event;
};

const rightClick = (owner, target, clientX = 30, clientY = 20) =>
  dispatch(owner, 'contextmenu', target, { clientX, clientY });

test('the shared context menu stacks above the layout and below modals', () => {
  const menuStyles = readFileSync(new URL('../src/component/group/index.css', import.meta.url), 'utf8');
  const layers = readFileSync(new URL('../src/style/zindex/index.css', import.meta.url), 'utf8');
  const menuLayer = menuStyles.match(/\.context-menu-popup\s*\{[^}]*\bz-index:\s*var\((--z-index-[\w-]+)\);/)?.[1];

  assert.ok(menuLayer, 'the context menu uses a shared stacking layer');

  const layer = name => Number(layers.match(new RegExp(`${name}:\\s*(\\d+);`))?.[1]);
  assert.ok(layer(menuLayer) > layer('--z-index-layout'));
  assert.ok(layer(menuLayer) < layer('--z-index-modal'));
});

test('visible title and header space open one focused edit item without running its action', () => {
  const { document, header, title, menu, calls } = fixture();

  for (const target of [title, header]) {
    assert.equal(rightClick(header, target).defaultPrevented, true);
    assert.equal(calls(), 0);
    assert.equal(menu().children.length, 1);
    const [item] = menu().children;
    assert.equal(item.attributes.get('role'), 'menuitem');
    assert.equal(item.selector, 'button');
    assert.equal(item.type, 'button');
    assert.equal(item.textContent, '그룹 편집');
    assert.equal(document.activeElement, item);
    dispatch(document, 'keydown', item, { key: 'Escape' });
  }

  rightClick(header, title);
  const [item] = menu().children;
  dispatch(item, 'click', item);
  dispatch(item, 'click', item);
  assert.equal(menu(), undefined);
  assert.equal(calls(), 1);
});

test('header controls and clicks outside the header retain the native context menu', () => {
  const { document, header, groupBody, menu, append } = fixture();

  for (const selector of ['button', 'a', '[draggable="true"]', '.group-control-sort']) {
    const control = append(header, selector);
    const child = append(control, 'span');
    assert.equal(rightClick(header, child).defaultPrevented, false);
    assert.equal(menu(), undefined);
  }

  for (const target of [groupBody, document.body]) {
    assert.equal(rightClick(target, target).defaultPrevented, false);
    assert.equal(menu(), undefined);
  }
});

test('a header with no visible title or controls does not intercept right-click', () => {
  const { header, menu } = fixture(false);
  assert.equal(rightClick(header, header).defaultPrevented, false);
  assert.equal(menu(), undefined);
});

test('Escape restores focus and an outside click dismisses without canceling the click', () => {
  const { document, header, title, groupBody, menu, calls } = fixture();
  groupBody.focus();
  rightClick(header, title);
  const [item] = menu().children;
  assert.equal(dispatch(document, 'keydown', item, { key: 'Escape' }).defaultPrevented, true);
  assert.equal(menu(), undefined);
  assert.equal(document.activeElement, groupBody);

  rightClick(header, title);
  dispatch(document, 'click', menu());
  assert.ok(menu());
  assert.equal(dispatch(document, 'click', groupBody).defaultPrevented, false);
  assert.equal(menu(), undefined);
  assert.equal(calls(), 0);
});

test('menu placement follows the pointer and clamps at the viewport boundaries', () => {
  const { header, title, menu } = fixture();

  rightClick(header, title);
  assert.equal(menu().style.left, '30px');
  assert.equal(menu().style.top, '20px');

  const firstMenu = menu();
  rightClick(header, title, 295, 199);
  assert.equal(firstMenu.isConnected, false);
  assert.equal(menu().style.left, '180px');
  assert.equal(menu().style.top, '160px');

  rightClick(header, title, -15, -5);
  assert.equal(menu().style.left, '0px');
  assert.equal(menu().style.top, '0px');
});
