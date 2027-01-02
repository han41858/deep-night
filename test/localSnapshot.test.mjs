import assert from 'node:assert/strict';
import test from 'node:test';
import { localSnapshotWriter, mergeLocalSnapshot } from '../src/component/data/localSnapshot.mjs';

const base = { state: { theme: 'old', layout: 'old' }, bookmark: [{ name: { text: 'Group' }, items: [] }] };
const withBookmark = { ...base, bookmark: [{ ...base.bookmark[0], items: [{ timestamp: 1, url: 'https://example.com' }] }] };
const withTheme = { ...base, state: { ...base.state, theme: 'new' } };

test('merges stale-tab edits in either order and keeps unrelated deletions', () => {
  const expected = { state: withTheme.state, bookmark: withBookmark.bookmark };
  assert.deepEqual(mergeLocalSnapshot(base, withTheme, withBookmark), expected);
  assert.deepEqual(mergeLocalSnapshot(base, withBookmark, withTheme), expected);
  assert.deepEqual(mergeLocalSnapshot(withBookmark, { ...withTheme, bookmark: withBookmark.bookmark }, base),
    { ...base, state: withTheme.state });
  assert.equal(mergeLocalSnapshot(base, withTheme, { ...base, state: { ...base.state, theme: 'other' } }).state.theme, 'new');
});

test('queued writers read the latest snapshot and stale tabs cannot undo an explicit replacement', async () => {
  let data = base;
  let revision = 0;
  let queue = Promise.resolve();
  const options = {
    read: () => data,
    write: snapshot => { data = snapshot; },
    generation: () => revision,
    advanceGeneration: () => ++revision,
    locks: { request: (_name, action) => { queue = queue.then(action); return queue; } },
    name: 'local-test',
    initial: base
  };
  const a = localSnapshotWriter(options);
  const b = localSnapshotWriter(options);
  await Promise.all([a.save(withBookmark), b.save(withTheme)]);
  assert.deepEqual(data, { state: withTheme.state, bookmark: withBookmark.bookmark });
  await b.replace(() => { data = base; });
  assert.equal(await a.save(withBookmark), false);
  assert.deepEqual(data, base);
});

test('without Web Locks, sequential saves still merge and active sync keeps its own result', async () => {
  let data = withBookmark;
  const writer = localSnapshotWriter({
    read: () => data, write: snapshot => { data = snapshot; }, generation: () => null, initial: base
  });
  assert.equal(await writer.save(withTheme), true);
  assert.deepEqual(data.bookmark, withBookmark.bookmark);
  const activeResult = { ...data, state: { theme: 'synced' } };
  await writer.save(withTheme, () => activeResult);
  assert.deepEqual(data, activeResult);
});
