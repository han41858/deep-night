import assert from 'node:assert/strict';
import test from 'node:test';
import { withoutSearchFields, withoutSearchState } from '../src/component/data/searchState.mjs';
import { diff, project } from '../src/component/cloudSync/model.mjs';
import { createBackup } from '../src/component/data/backup.mjs';

const snapshot = {
  version: '7.6.0',
  state: { search: true, header: { search: { string: 'synthetic-query', show: true } }, bookmark: {} },
  bookmark: [{ name: { text: 'Group' }, items: [{ url: 'https://example.com', searchMatch: true }] }]
};

test('transient search fields are absent from persistent snapshots, diffs and new backups', async () => {
  const persistent = withoutSearchState(snapshot);
  assert.equal(persistent.state.header.search.show, true);
  assert.equal(persistent.bookmark[0].items[0].url, 'https://example.com');
  assert.equal(snapshot.bookmark[0].items[0].searchMatch, true);
  assert.deepEqual(diff(project(snapshot, persistent), project(persistent, persistent)), []);
  const { blob } = await createBackup(snapshot, persistent.state, new Date(0), null);
  const data = JSON.stringify(persistent) + await blob.text();
  assert.doesNotMatch(data, /synthetic-query|searchMatch/);
});

test('pending legacy fields are cleaned without changing clocks or other bookmark values', () => {
  const record = { clock: 4, fields: {
    '["state","header","search","string"]': { value: 'synthetic-query', clock: 4 },
    '["bookmark"]': { value: snapshot.bookmark, previous: snapshot.bookmark, clock: 3 }
  } };
  const cleaned = withoutSearchFields(record);
  assert.equal(cleaned.clock, 4);
  assert.equal(cleaned.fields['["bookmark"]'].clock, 3);
  assert.equal(cleaned.fields['["bookmark"]'].value[0].items[0].url, 'https://example.com');
  assert.doesNotMatch(JSON.stringify(cleaned), /synthetic-query|searchMatch/);
});
