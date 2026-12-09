import assert from 'node:assert/strict';
import test from 'node:test';
import { composeTabGroup, composeTabGroupPreview } from '../src/component/savedTabGroup/model.mjs';

const first = 'https://first.example/';
const second = 'https://second.example/';
const third = 'http://third.example/';

const previewUnits = units => composeTabGroupPreview('Group', units).units;

test('preview snapshots reflect tab additions, moves, URL edits, and removals', () => {
  const units = [[first], [second]];
  const initial = previewUnits(units);

  units.push([third]);
  assert.deepEqual(previewUnits(units), [[{ url: first }], [{ url: second }], [{ url: third }]]);

  const [moved] = units.splice(1, 1);
  units.unshift(moved);
  assert.deepEqual(previewUnits(units), [[{ url: second }], [{ url: first }], [{ url: third }]]);

  units[1][0] = 'https://edited.example/';
  assert.deepEqual(previewUnits(units), [[{ url: second }], [{ url: 'https://edited.example/' }], [{ url: third }]]);

  units.splice(1, 1);
  assert.deepEqual(previewUnits(units), [[{ url: second }], [{ url: third }]]);
  assert.deepEqual(initial, [[{ url: first }], [{ url: second }]]);
});

test('preview snapshots preserve split units and their left-to-right order', () => {
  assert.deepEqual(previewUnits([[first, second], [third]]), [
    [{ url: first }, { url: second }],
    [{ url: third }]
  ]);
  assert.deepEqual(previewUnits([[second, first], [third]]), [
    [{ url: second }, { url: first }],
    [{ url: third }]
  ]);
  assert.deepEqual(previewUnits([[second], [first], [third]]), [
    [{ url: second }],
    [{ url: first }],
    [{ url: third }]
  ]);
});

test('preview filters incomplete URLs without relaxing save validation or mutating the draft', () => {
  const units = Object.freeze([
    Object.freeze(['  ']),
    Object.freeze(['https://', ` ${second} `]),
    Object.freeze([` ${first} `, third]),
    Object.freeze(['file:///example'])
  ]);

  assert.deepEqual(composeTabGroupPreview(' Group ', units), {
    title: 'Group',
    units: [[{ url: second }], [{ url: first }, { url: third }]]
  });
  assert.equal(composeTabGroup(' Group ', units), null);
  assert.equal(composeTabGroup('Group', [[first, '']]), null);
  assert.deepEqual(composeTabGroup(' Group ', [[` ${first} `, second], [third]]), {
    title: 'Group',
    units: [[{ url: first }, { url: second }], [{ url: third }]]
  });
});

test('preview can be empty while saving still requires at least one valid tab', () => {
  assert.deepEqual(previewUnits([]), []);
  assert.deepEqual(previewUnits([['', 'https://']]), []);
  assert.equal(composeTabGroup('Group', []), null);
});
