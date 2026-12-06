import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pruneSplitPairs, setSplitPartner, splitPartner, validSplitPairs } from '../src/component/group/splitPairs.mjs';

test('split pairs are bidirectional, exclusive and preserve left-right order through sorting', () => {
  const group = { items: [101, 102, 103].map(timestamp => ({ timestamp })) };
  const [first, second, third] = group.items;
  setSplitPartner(group, second, '101');
  assert.deepEqual(group.splitPairs, { 101: '102' });
  assert.equal(splitPartner(group, first), '102');
  assert.equal(splitPartner(group, second), '101');
  group.items.reverse();
  pruneSplitPairs(group);
  assert.deepEqual(group.splitPairs, { 101: '102' });

  setSplitPartner(group, third, '102');
  assert.deepEqual(group.splitPairs, { 103: '102' });
  assert.equal(splitPartner(group, first), undefined);
  setSplitPartner(group, second, null);
  assert.equal(group.splitPairs, undefined);
});

test('normalization of imported overlapping relations is independent of property insertion order', () => {
  const [a, b, c] = ['1765000000001', '1765000000002', '1765000000003'];
  const items = [a, b, c].map(timestamp => ({ timestamp }));
  const left = { items, splitPairs: { [b]: c, [a]: b } };
  const right = { items, splitPairs: { [a]: b, [b]: c } };
  assert.deepEqual(validSplitPairs(left), { [a]: b });
  assert.deepEqual(validSplitPairs(right), { [a]: b });
});
