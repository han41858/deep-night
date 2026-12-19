import assert from 'node:assert/strict';
import test from 'node:test';
import { renderParts } from '../src/component/date/renderParts.mjs';

test('date and clock parts retain their nodes and only write changed text', t => {
  let textWrites = 0;
  let replacements = 0;
  const textNode = (text = '') => ({
    get textContent() { return text; },
    set textContent(value) { text = value; textWrites++; }
  });
  const originalDocument = globalThis.document;
  globalThis.document = {
    createElement: () => textNode(),
    createTextNode: textNode
  };
  t.after(() => {
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  });

  const container = {
    childNodes: [],
    replaceChildren(...children) { replacements++; this.childNodes = children; }
  };
  const parts = [['', '12'], ['date-locale-literal', ':'], ['', '34']];
  renderParts(container, parts);
  const initial = container.childNodes;
  const initialWrites = textWrites;

  renderParts(container, parts);
  assert.equal(container.childNodes, initial);
  assert.equal(textWrites, initialWrites);
  assert.equal(replacements, 1);

  renderParts(container, [['', '12'], ['date-locale-literal', ':'], ['', '35']]);
  assert.equal(container.childNodes, initial);
  assert.equal(textWrites, initialWrites + 1);
  assert.equal(initial[2].textContent, '35');

  renderParts(container, [['clock-minute', '35']]);
  assert.equal(replacements, 2);
  assert.equal(container.childNodes[0].className, 'clock-minute');
});
