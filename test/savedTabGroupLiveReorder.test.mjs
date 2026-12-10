import assert from 'node:assert/strict';
import test from 'node:test';
import { createTabRowDragPreview, createTabRowReorder } from '../src/component/savedTabGroup/reorder.mjs';

function eventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    dispatch(type, properties = {}) {
      const event = {
        target: this,
        clientX: 0,
        clientY: 0,
        dataTransfer: { setData() {}, setDragImage() {} },
        preventDefault() { this.defaultPrevented = true; },
        ...properties
      };
      listeners.get(type)?.(event);
      return event;
    }
  };
}

function editorFixture(reducedMotion = false) {
  const units = [['first'], ['left', 'right'], ['last']];
  const updates = [];
  const focused = [];
  const animations = [];
  const classes = new Set();
  const rows = {
    ...eventTarget(),
    children: [],
    classList: { add: name => classes.add(name), remove: name => classes.delete(name) },
    ownerDocument: {
      defaultView: { matchMedia: () => ({ matches: reducedMotion }) }
    },
    getBoundingClientRect() { return { top: 100 }; }
  };
  const visualRows = () => rows.children.slice().sort((a, b) => Number(a.style.order) - Number(b.style.order));
  const bind = createTabRowReorder(units, rows, () => {
    updates.push(units.map(unit => unit.slice()));
    mount();
  }, index => focused.push(index), createTabRowDragPreview(rows));

  function mount() {
    rows.children = units.map((unit, index) => {
      const classes = new Set();
      const row = {
        ...eventTarget(),
        unit,
        handle: eventTarget(),
        style: { order: '' },
        classList: {
          add: name => classes.add(name),
          remove: name => classes.delete(name),
          contains: name => classes.has(name)
        },
        offsetHeight: unit.length === 2 ? 60 : 40,
        get offsetTop() {
          const ordered = visualRows();
          return ordered.slice(0, ordered.indexOf(this))
            .reduce((top, item) => top + item.offsetHeight + 10, 0);
        },
        getBoundingClientRect() {
          return { left: 0, top: rows.getBoundingClientRect().top + this.offsetTop + (this.translation ?? 0) };
        },
        animate(frames) {
          animations.push(frames);
          this.translation = Number.parseFloat(frames[0].transform.slice('translateY('.length));
          return { cancel: () => { this.translation = 0; } };
        }
      };
      bind(row, row.handle, index);
      return row;
    });
  }

  mount();
  return { units, rows, updates, focused, animations, visualRows, classes };
}

const dragging = 'compose-tab-dragging';
const dropTarget = 'compose-tab-drop-target';

test('live drag opens a slot without changing the draft or repeating the same animation', () => {
  const { units, rows, updates, focused, animations, visualRows, classes } = editorFixture();
  const [first, pair, last] = rows.children;
  pair.handle.dispatch('dragstart', { clientY: 155 });
  assert.ok(classes.has('compose-tab-rows-dragging'));
  last.dispatch('dragover', { clientY: 245 });

  assert.deepEqual(visualRows(), [first, last, pair]);
  assert.deepEqual(rows.children, [first, pair, last]);
  assert.ok(pair.classList.contains(dragging));
  assert.ok(pair.classList.contains(dropTarget));
  assert.ok(animations.length > 0);
  const animated = animations.length;

  // The row reported by hit testing can change underneath a stationary pointer.
  pair.dispatch('dragover', { clientY: 245 });
  last.dispatch('dragover', { clientY: 245 });
  assert.equal(animations.length, animated);
  assert.deepEqual(units, [['first'], ['left', 'right'], ['last']]);
  assert.deepEqual(updates, []);
  assert.deepEqual(focused, []);

  rows.dispatch('drop', { clientY: 245 });
  assert.equal(classes.size, 0);
  pair.handle.dispatch('dragend');
  assert.deepEqual(units, [['first'], ['last'], ['left', 'right']]);
  assert.strictEqual(units[2], pair.unit);
  assert.deepEqual(updates, [[['first'], ['last'], ['left', 'right']]]);
  assert.deepEqual(focused, [2]);
  assert.equal(pair.classList.contains(dragging), false);
  assert.equal(pair.classList.contains(dropTarget), false);
});

for (const cancellation of ['Escape', 'drop outside the list']) {
  test(`${cancellation} restores the visual order without committing`, () => {
    const { units, rows, updates, focused, visualRows, classes } = editorFixture();
    const [first, pair, last] = rows.children;
    const focusCalls = [];
    last.handle.ownerDocument = { activeElement: last.handle };
    last.handle.isConnected = true;
    last.handle.focus = options => focusCalls.push(options);
    last.handle.dispatch('dragstart', { clientY: 225 });
    first.dispatch('dragover', { clientY: 95 });
    assert.deepEqual(visualRows(), [last, first, pair]);

    // Both native cancellation paths end the source drag without a list drop.
    last.handle.dispatch('dragend', { dataTransfer: { dropEffect: 'none' } });
    assert.equal(classes.size, 0);
    assert.deepEqual(focusCalls, [{ preventScroll: true }]);
    assert.deepEqual(visualRows(), [first, pair, last]);
    assert.ok(rows.children.every(row => row.style.order === ''));
    assert.equal(last.classList.contains(dragging), false);
    assert.equal(last.classList.contains(dropTarget), false);
    assert.deepEqual(units, [['first'], ['left', 'right'], ['last']]);
    assert.deepEqual(updates, []);
    assert.deepEqual(focused, []);
  });
}

test('reduced motion keeps the live slot and commits a drop in a row gap without animation', () => {
  const { rows, updates, focused, animations, visualRows } = editorFixture(true);
  const [first, pair, last] = rows.children;
  first.handle.dispatch('dragstart', { clientY: 105 });
  const over = rows.dispatch('dragover', { clientY: 215 });
  assert.equal(over.defaultPrevented, true);
  assert.equal(over.dataTransfer.dropEffect, 'move');
  assert.deepEqual(visualRows(), [pair, first, last]);
  assert.deepEqual(updates, []);
  rows.dispatch('drop', { clientY: 215 });
  assert.deepEqual(updates, [[['left', 'right'], ['first'], ['last']]]);
  assert.deepEqual(focused, [1]);
  assert.deepEqual(animations, []);
});

test('the drop slot stays put when the pointer jitters around the original slot boundary', () => {
  const { rows, updates, animations, visualRows } = editorFixture();
  const [first, pair, last] = rows.children;
  first.handle.dispatch('dragstart', { clientY: 115 });

  rows.dispatch('dragover', { clientY: 168 });
  assert.deepEqual(visualRows(), [first, pair, last]);
  assert.equal(animations.length, 0);

  rows.dispatch('dragover', { clientY: 170 });
  assert.deepEqual(visualRows(), [pair, first, last]);
  const animated = animations.length;
  rows.dispatch('dragover', { clientY: 163 });
  rows.dispatch('dragover', { clientY: 167 });
  assert.deepEqual(visualRows(), [pair, first, last]);
  assert.equal(animations.length, animated);
  assert.deepEqual(updates, []);

  rows.dispatch('drop', { clientY: 163 });
  assert.deepEqual(updates, [[['left', 'right'], ['first'], ['last']]]);
});

test('grab height does not change how far a tab row must travel to swap', () => {
  for (const grabY of [153, 195]) {
    const { rows, updates, visualRows } = editorFixture();
    const [first, pair, last] = rows.children;
    pair.handle.dispatch('dragstart', { clientY: grabY });

    // The pair starts at 150, the last row at 220.
    rows.dispatch('dragover', { clientY: grabY + 72 });
    assert.deepEqual(visualRows(), [first, pair, last]);
    rows.dispatch('dragover', { clientY: grabY + 75 });
    assert.deepEqual(visualRows(), [first, last, pair]);
    rows.dispatch('drop', { clientY: grabY + 75 });
    assert.deepEqual(updates, [[['first'], ['last'], ['left', 'right']]]);
  }
});

test('reversing mid-animation continues from the current visual positions', () => {
  const { rows, animations, visualRows } = editorFixture();
  const [first, pair, last] = rows.children;
  first.handle.dispatch('dragstart', { clientY: 120 });
  rows.dispatch('dragover', { clientY: 185 });
  assert.deepEqual(visualRows(), [pair, first, last]);

  first.translation = -20;
  pair.translation = 15;
  const before = [first, pair].map(row => row.getBoundingClientRect().top);
  const previousCount = animations.length;
  rows.dispatch('dragover', { clientY: 165 });
  assert.deepEqual(visualRows(), [first, pair, last]);
  assert.ok(animations.length > previousCount);
  assert.deepEqual([first, pair].map(row => row.getBoundingClientRect().top), before);
});

test('a tall split pair can move above a short first row without leaving the list', () => {
  const { rows, updates, visualRows } = editorFixture();
  const [first, pair, last] = rows.children;

  pair.handle.dispatch('dragstart', { clientY: 160 });
  rows.dispatch('dragover', { clientY: 105 });
  assert.deepEqual(visualRows(), [pair, first, last]);
  rows.dispatch('drop', { clientY: 105 });
  assert.deepEqual(updates, [[['left', 'right'], ['first'], ['last']]]);
});
