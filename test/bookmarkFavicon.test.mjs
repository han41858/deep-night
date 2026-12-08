import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bookmarkDefault } from '../src/component/bookmarkDefault/index.js';
import { faviconPreview, faviconUrl } from '../src/component/bookmarkTile/favicon.mjs';

test('new bookmarks default to favicon and a plain bookmark renders as one unit', () => {
  const url = 'https://example.com/';
  assert.equal(bookmarkDefault.display.visual.type, 'favicon');
  assert.deepEqual(faviconPreview({ url }), { units: [[{ url }]], hidden: 0 });
});

test('counts saved units and preserves their order and the left and right URLs', () => {
  const units = [1, 2, 1, 2, 2, 1, 1].map((size, index) =>
    Array.from({ length: size }, (_, side) => ({ url: `https://example.com/${index}/${side}` }))
  );
  for (const count of [1, 2, 3, 4]) {
    const visible = units.slice(0, count);
    assert.deepEqual(faviconPreview({ savedTabGroup: { units: visible } }), { units: visible, hidden: 0 });
  }
  assert.deepEqual(faviconPreview({ savedTabGroup: { units } }), { units: units.slice(0, 3), hidden: 4 });
  const splits = [units[1], units[3], units[4], units[1]];
  assert.equal(faviconPreview({ savedTabGroup: { units: splits } }).units.flat().length, 8);
});

test('resolves HTTP icons only through the local Chrome favicon endpoint', () => {
  const runtime = { id: 'extension', getURL: path => 'chrome-extension://extension' + path };
  const icon = new URL(faviconUrl('https://user:pass@example.com/bookmark#part', runtime));
  assert.equal(icon.origin, 'null');
  assert.equal(icon.protocol, 'chrome-extension:');
  assert.equal(icon.pathname, '/_favicon/');
  assert.equal(icon.searchParams.get('pageUrl'), 'https://example.com/bookmark');
  for (const url of ['file:///tmp/private', 'chrome://settings', 'not a URL']) {
    assert.equal(faviconUrl(url, runtime), '');
  }
  assert.equal(faviconUrl('https://example.com/', {}), '');
});
