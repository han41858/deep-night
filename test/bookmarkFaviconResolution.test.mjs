import assert from 'node:assert/strict';
import test from 'node:test';
import { faviconUrl, renderFavicons } from '../src/component/bookmarkTile/favicon.mjs';

const runtime = {
  id: 'test-extension',
  getURL: (path) => `chrome-extension://test-extension${path}`,
};
const fallback = 'icon/favicon.svg';

function stubGlobal(t, name, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  t.after(() => {
    if (original) {
      Object.defineProperty(globalThis, name, original);
    } else {
      delete globalThis[name];
    }
  });
}

function stubDocument(t) {
  stubGlobal(t, 'document', {
    createElement() {
      return {
        children: [],
        classList: { toggle() {} },
        setAttribute() {},
        addEventListener() {},
        append(child) {
          this.children.push(child);
        },
      };
    },
  });
}

test('bookmark previews use device density only for representative icons', async (t) => {
  stubDocument(t);
  stubGlobal(t, 'chrome', { runtime });
  const urls = ['https://example.com/first', 'https://example.org/second'];
  const bookmark = {
    savedTabGroup: { units: [urls.map((url) => ({ url }))] },
  };

  for (const [density, representativeSize] of [[1, '64'], [2, '128']]) {
    await t.test(`DPR ${density}`, (densityTest) => {
      stubGlobal(densityTest, 'devicePixelRatio', density);
      for (const [footer, size] of [[false, representativeSize], [true, '32']]) {
        const preview = renderFavicons(bookmark, footer);
        const requests = preview.children[0].children.map((image) => new URL(image.src));
        assert.deepEqual(requests.map((request) => request.pathname), ['/_favicon/', '/_favicon/']);
        assert.deepEqual(requests.map((request) => request.searchParams.get('pageUrl')), urls);
        assert.deepEqual(requests.map((request) => request.searchParams.get('size')), [size, size]);
      }
    });
  }
});

test('faviconUrl keeps the 32px default for direct callers', () => {
  const request = new URL(faviconUrl('https://example.com/', runtime));
  assert.equal(request.searchParams.get('size'), '32');
});

test('both previews keep the bundled icon for unsupported URLs or a missing Chrome runtime', (t) => {
  stubDocument(t);
  stubGlobal(t, 'chrome', { runtime });
  for (const footer of [false, true]) {
    const preview = renderFavicons({ url: 'file:///bookmark.html' }, footer);
    assert.equal(preview.children[0].children[0].src, fallback);
  }

  globalThis.chrome.runtime = undefined;
  for (const footer of [false, true]) {
    const preview = renderFavicons({ url: 'https://example.com/' }, footer);
    assert.equal(preview.children[0].children[0].src, fallback);
  }
});
