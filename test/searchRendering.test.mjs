import assert from 'node:assert/strict';
import test from 'node:test';
import { collectSearchResults, destroySortables } from '../src/component/search/results.mjs';

test('one pass counts matching bookmarks per original group and tracks unchanged results', () => {
  const groups = [{ items: [] }, { items: [{ name: 'one' }, { name: 'two' }] }, { items: [{ name: 'two' }] }];
  let visited = 0;
  const matches = item => { visited++; return item.name === 'two'; };
  const result = collectSearchResults(groups, matches);
  assert.equal(visited, 3);
  assert.equal(result.total, 2);
  assert.equal(result.changed, true);
  assert.deepEqual(result.group.map(value => value.searchMatch), [0, 1, 1]);
  assert.equal(collectSearchResults(groups, matches).changed, false);
  assert.equal(collectSearchResults(groups, () => false).total, 0);
});

test('each removed bookmark sortable is destroyed once', () => {
  let destroyed = 0;
  const instances = [{ destroy() { destroyed++; } }, { destroy() { destroyed++; } }];
  destroySortables(instances);
  destroySortables(instances);
  assert.equal(destroyed, 2);
  assert.deepEqual(instances, []);
});
