import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gzipSync, gunzipSync } from 'node:zlib';
import { backupClipboard, createBackup, readBackup, validateRestorableBackup } from '../src/component/data/backup.mjs';
import { apply, diff, hydrate, project, resolve } from '../src/component/cloudSync/model.mjs';
import { state } from '../src/component/state/index.js';
import { groupDefault } from '../src/component/groupDefault/index.js';

const defaults = state.get.default();
const empty = { nightTab: true, version: '7.6.0', state: defaults, bookmark: [] };

test('gzip file and clipboard preserve local media, changed state and saved tabs', async () => {
  const snapshot = structuredClone(empty);
  snapshot.state.layout.favicon = 'data:image/png;base64,AA==';
  snapshot.state.theme.style = 'light';
  snapshot.bookmark.push({
    ...groupDefault,
    items: [{
      url: 'https://example.com',
      savedTabGroup: { title: '업무', units: [[{ url: 'https://example.com' }, { url: 'https://example.org' }]] }
    }]
  });
  const backup = await createBackup(snapshot, defaults, new Date('2026-12-07T15:01:02Z'));
  assert.equal(backup.filename, 'deepNight-backup-20261208_000102_KST.json.gz');
  const bytes = Buffer.from(await backup.blob.arrayBuffer());
  const { createdAt, state: archived, ...metadata } = JSON.parse(gunzipSync(bytes));
  assert.equal(createdAt, '2026-12-08T00:01:02+09:00');
  assert.deepEqual(archived, { layout: { favicon: 'data:image/png;base64,AA==' }, theme: { style: 'light' } });
  assert.equal(metadata.formatVersion, 1);
  assert.deepEqual(await readBackup(backup.blob, defaults, empty.version), snapshot);
  const clipboard = await backupClipboard(backup);
  assert.equal(clipboard, 'deepNight-backup:' + bytes.toString('base64'));
  assert.deepEqual(await readBackup(clipboard, defaults, empty.version), snapshot);
  assert.deepEqual(await readBackup(bytes.toString('base64'), defaults, empty.version), snapshot);
});

test('plain fallback and legacy nightTab JSON use the same restore snapshot', async () => {
  const backup = await createBackup(empty, defaults, new Date('2026-12-07T14:59:59Z'), null);
  assert.equal(backup.filename, 'deepNight-backup-20261207_235959_KST.json');
  assert.deepEqual(await readBackup(await backupClipboard(backup), defaults, empty.version), empty);
  assert.deepEqual(await readBackup(new Blob([JSON.stringify(empty)]), defaults, empty.version), empty);
});

test('version 1 keeps the original dark fallback and preserves all explicit theme modes', async () => {
  const oldBackup = {
    format: 'deepNight-backup', formatVersion: 1, dataVersion: empty.version,
    createdAt: '2026-12-07T23:59:59+09:00', state: {}, bookmark: []
  };
  assert.equal((await readBackup(JSON.stringify(oldBackup), defaults, empty.version)).state.theme.style, 'dark');

  for (const style of ['system', 'dark', 'light']) {
    const snapshot = structuredClone(empty);
    snapshot.state.theme.style = style;
    const backup = await createBackup(snapshot, defaults, new Date(), null);
    const archived = JSON.parse(await backup.blob.text());
    assert.equal(archived.formatVersion, 1);
    assert.equal(archived.state.theme?.style, style === 'dark' ? undefined : style);
    assert.deepEqual(await readBackup(backup.blob, defaults, empty.version), snapshot);
  }
});

test('unsupported versions, damaged gzip, dangerous keys and oversized payloads are rejected', async () => {
  const backup = await createBackup(empty, defaults, new Date(), null);
  const json = JSON.parse(await backup.blob.text());
  await assert.rejects(readBackup(JSON.stringify({ ...json, formatVersion: 2 }), defaults, empty.version), { code: 'backupVersion' });
  await assert.rejects(readBackup(JSON.stringify({ ...json, dataVersion: '7.5.0' }), defaults, empty.version),
    { code: 'backupVersion' });
  await assert.rejects(readBackup(JSON.stringify({ ...json, state: { theme: { style: {} } } }), defaults, empty.version),
    { code: 'backupInvalid' });
  await assert.rejects(readBackup(new Blob([new Uint8Array([31, 139, 8])]), defaults, empty.version), { code: 'backupGzip' });
  await assert.rejects(readBackup('{"nightTab":true,"version":"7.6.0","state":{"__proto__":{}}}', defaults, empty.version),
    { code: 'backupInvalid' });
  await assert.rejects(readBackup(JSON.stringify({ ...json, state: { theme: null } }), defaults, empty.version),
    { code: 'backupInvalid' });
  const large = 'x'.repeat(8 * 1024 * 1024 + 1);
  await assert.rejects(readBackup(new Blob([gzipSync(large)]), defaults, empty.version), { code: 'backupTooLarge' });
  await assert.rejects(createBackup({ ...empty, state: { ...defaults, large } }, defaults), { code: 'backupTooLarge' });
});

test('an imported snapshot supersedes an observed older Cloud Sync setting', async () => {
  const old = project(empty, empty);
  const snapshot = structuredClone(empty);
  snapshot.state.language = 'ko';
  const imported = await readBackup((await createBackup(snapshot, defaults)).blob, defaults, empty.version);
  const restored = project(imported, empty);
  const prior = '00000000-0000-4000-8000-000000000001';
  const restoring = '00000000-0000-4000-8000-000000000002';
  const path = JSON.stringify(['state', 'language']);
  const fields = diff(old, restored).map(([key, change]) => [key, { ...change, clock: 2, seen: { [prior]: 1 } }]);
  const { winners } = resolve({
    [prior]: { clock: 1, fields: { [path]: { value: 'en_GB', clock: 1, seen: {} } } },
    [restoring]: { clock: 2, fields: Object.fromEntries(fields) }
  });
  assert.equal(hydrate(empty, apply(old, winners)).state.language, 'ko');
});

test('incomplete groups and wrong scalar types fail before restoration', async () => {
  const current = {
    format: 'deepNight-backup', formatVersion: 1, dataVersion: empty.version,
    createdAt: '2026-12-07T23:59:59+09:00', state: {}, bookmark: []
  };
  for (const item of [{}, { url: true }, { url: 'https://example.com', display: { name: { text: 4 } } }]) {
    const bad = { ...current, bookmark: [{ ...groupDefault, items: [item] }] };
    await assert.rejects(readBackup(JSON.stringify(bad), defaults, empty.version), { code: 'backupInvalid' });
  }
  await assert.rejects(readBackup(JSON.stringify({ ...empty, version: '99.1.0' }), defaults, empty.version),
    { code: 'backupVersion' });
  await assert.rejects(readBackup(JSON.stringify({ ...current, state: { header: { search: { show: 'yes' } } } }), defaults, empty.version),
    { code: 'backupInvalid' });
});

test('preparing a restore fills missing render defaults without modifying the source', () => {
  const snapshot = { ...empty, bookmark: [{ items: [{ url: 'file:///local' }] }] };
  const restored = validateRestorableBackup(snapshot, defaults, empty.version);
  assert.equal(restored.bookmark[0].name.text, '');
  assert.equal(restored.bookmark[0].items[0].display.visual.type, 'favicon');
  assert.equal(restored.bookmark[0].items[0].url, 'file:///local');
  assert.deepEqual(snapshot.bookmark, [{ items: [{ url: 'file:///local' }] }]);
  assert.throws(() => validateRestorableBackup({ ...empty, bookmark: [{ items: [{}] }] }, defaults, empty.version),
    { code: 'backupInvalid' });
});
