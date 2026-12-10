import assert from 'node:assert/strict';
import test from 'node:test';
import { createTabRowReorder } from '../src/component/savedTabGroup/reorder.mjs';

function editor(units, reduceMotion = false) {
  const renders = [];
  const focused = [];
  const animations = [];
  const rows = {
    children: [],
    ownerDocument: { defaultView: { matchMedia: () => ({ matches: reduceMotion }) } }
  };
  const bindReorder = createTabRowReorder(units, rows, () => renders.push(units.flat()), index => focused.push(index));

  function row(index) {
    const element = new EventTarget();
    element.classList = new Set();
    element.classList.remove = name => element.classList.delete(name);
    element.getBoundingClientRect = () => ({ top: index * 50, left: 0 });
    element.animate = (frames, options) => animations.push({ index, frames, options });
    rows.children[index] = element;
    const handle = new EventTarget();
    bindReorder(element, handle, index);
    return { element, handle };
  }

  return { row, renders, focused, animations };
}

function dispatch(target, type) {
  const event = new Event(type, { cancelable: true });
  event.dataTransfer = { setData() {}, setDragImage() {} };
  target.dispatchEvent(event);
  return event;
}

test('moving a split row refreshes the preview once and focuses the row at its new position', () => {
  const units = [['left', 'right'], ['single']];
  const { row, renders, focused, animations } = editor(units);
  const first = row(0);
  const second = row(1);

  dispatch(first.handle, 'dragstart');
  const over = dispatch(second.element, 'dragover');
  assert.equal(over.defaultPrevented, true);
  assert.equal(over.dataTransfer.dropEffect, 'move');
  assert.ok(first.element.classList.has('compose-tab-dragging'));
  assert.ok(second.element.classList.has('compose-tab-drop-target'));
  dispatch(second.element, 'drop');

  assert.deepEqual(units, [['single'], ['left', 'right']]);
  assert.deepEqual(renders, [['single', 'left', 'right']]);
  assert.deepEqual(focused, [1]);
  assert.equal(first.element.classList.size, 0);
  assert.equal(second.element.classList.size, 0);
  assert.deepEqual(animations.map(({ frames }) => frames[0].transform), ['translateY(50px)', 'translateY(-50px)']);
});

test('same-row drops, invalid targets, unrelated events and canceled drags keep the draft untouched', () => {
  const units = [['first'], ['second']];
  const { row, renders, focused } = editor(units);
  const first = row(0);
  const second = row(1);
  const invalid = row(2);

  dispatch(first.element, 'dragstart');
  assert.equal(dispatch(second.element, 'drop').defaultPrevented, false);
  dispatch(first.handle, 'dragstart');
  dispatch(first.element, 'drop');
  dispatch(first.handle, 'dragstart');
  dispatch(invalid.element, 'drop');
  dispatch(first.handle, 'dragstart');
  dispatch(second.element, 'dragover');
  dispatch(first.handle, 'dragend');
  assert.equal(first.element.classList.size, 0);
  assert.equal(second.element.classList.size, 0);
  assert.equal(dispatch(second.element, 'drop').defaultPrevented, false);

  assert.deepEqual(units, [['first'], ['second']]);
  assert.deepEqual(renders, []);
  assert.deepEqual(focused, []);
});

test('a single row has a disabled drag handle', () => {
  const { row } = editor([['only']]);
  const first = row(0);
  assert.equal(first.handle.disabled, true);
  assert.equal(first.handle.draggable, false);
  dispatch(first.handle, 'dragstart');
  assert.equal(dispatch(first.element, 'drop').defaultPrevented, false);
});

test('reduced motion moves the row without animating it', () => {
  const units = [['first'], ['second']];
  const { row, animations } = editor(units, true);
  const first = row(0);
  const second = row(1);

  dispatch(first.handle, 'dragstart');
  dispatch(second.element, 'drop');

  assert.deepEqual(units, [['second'], ['first']]);
  assert.deepEqual(animations, []);
});
