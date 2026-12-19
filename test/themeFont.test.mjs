import assert from 'node:assert/strict';
import test from 'node:test';
import { state } from '../src/component/state/index.js';
import { themeFont } from '../src/component/theme/font.js';

test('a stylesheet failure preserves the CSS family for installed fonts', async t => {
  const originals = { document: globalThis.document, FontFace: globalThis.FontFace };
  t.after(() => {
    for (const [name, value] of Object.entries(originals)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  });

  const requests = [];
  const classes = new Set();
  const properties = new Map();
  const fonts = Object.assign([], {
    check: () => true,
    load: async descriptor => {
      assert.match(descriptor, /Fjalla One/);
      return [];
    }
  });
  globalThis.FontFace = class {
    async load() { throw new Error('The local face name differs from its CSS family'); }
  };
  globalThis.document = {
    fonts,
    createElement: () => ({ remove() {} }),
    querySelectorAll: () => [],
    head: {
      appendChild(link) {
        requests.push(new URL(link.href).searchParams.get('family'));
        queueMicrotask(() => link.onerror());
      }
    },
    documentElement: {
      style: { setProperty: (name, value) => properties.set(name, value) },
      classList: { add: name => classes.add(name), remove: name => classes.delete(name) }
    }
  };

  state.set.default();
  Object.assign(state.get.current().theme.font.display, { name: 'Inter', weight: 700 });
  await themeFont('display', 'Fjalla One').load();

  assert.deepEqual(requests, ['Inter:wght@700', 'Inter:wght@400']);
  assert.equal(properties.get('--theme-font-display-name'), '"Inter", "Fjalla One", sans-serif');
  assert.equal(classes.has('is-display-font-loading'), false);
});
