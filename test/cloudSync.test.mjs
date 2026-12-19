import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { state } from '../src/component/state/index.js';
import { black } from '../src/component/themePreset/black/index.js';
import { createCloudSync } from '../src/component/cloudSync/controller.mjs';
import { isDateSeparator, localeDateParts } from '../src/component/date/locale.mjs';
import { apply, diff, hydrate, project, resolve } from '../src/component/cloudSync/model.mjs';
import { composeTabGroup } from '../src/component/savedTabGroup/model.mjs';
import { pruneSplitPairs, setSplitPartner, splitCandidates, splitPartner } from '../src/component/group/splitPairs.mjs';
import { pack, prefix, unpack } from '../src/component/cloudSync/storage.mjs';
import { compareHistory, decodeHistory, encodeHistory, restorePrevious } from './support/cloudSyncHistory.mjs';
import { bookmarkRecord, bookmarks, editBookmarks, version } from './support/cloudSyncStorageFixture.mjs';

const deviceA = '00000000-0000-4000-8000-000000000001';
const deviceB = '00000000-0000-4000-8000-000000000002';
const defaults = {
  nightTab: true,
  version: '7.6.0',
  state: {
    language: 'system', layout: { title: '', favicon: '', width: 80, padding: 40 },
    header: { edit: false, order: [] }, bookmark: { add: false }, group: { edit: false }, toolbar: { size: 100 },
    theme: {
      accent: { hsl: { h: 221 }, rgb: { r: 0 }, cycle: { active: false }, random: { active: false } },
      custom: { all: [], edit: false }
    },
    search: false, modal: false, menu: false
  },
  bookmark: [{ name: { text: 'Links' }, collapse: false, items: [
    { timestamp: 101, url: 'https://example.com/' },
    { timestamp: 102, url: 'https://example.org/' }
  ] }]
};

const base = project(defaults, defaults);
const copy = () => structuredClone(defaults);

function writer(before, after, clock = 1, seen = {}) {
  const changes = diff(before, after);
  return { clock, fields: Object.fromEntries(changes.map(([path, change]) => [path, { ...change, clock, seen }])) };
}

test('new devices have no defaults to upload; independent settings resolve in either arrival order', () => {
  const renderedDefaults = copy();
  renderedDefaults.state.header.order = ['clock', 'date', 'search', 'toolbar'];
  renderedDefaults.state.layout.breakpoint = 'sm';
  renderedDefaults.state.bookmark.item = {};
  assert.deepEqual(diff(base, project(renderedDefaults, defaults)), []);
  const first = copy();
  const second = copy();
  first.state.layout.width = 90;
  second.state.layout.padding = 25;
  const a = writer(base, project(first, defaults));
  const b = writer(base, project(second, defaults));
  for (const records of [{ [deviceA]: a, [deviceB]: b }, { [deviceB]: b, [deviceA]: a }]) {
    const { winners, conflicts } = resolve(records);
    assert.deepEqual(apply(base, winners).state.layout, { ...base.state.layout, width: 90, padding: 25 });
    assert.deepEqual(conflicts, []);
  }
});

test('independent bookmark additions and edits merge while an observed deletion stays deleted', () => {
  const first = copy();
  const second = copy();
  first.bookmark[0].items.splice(0, 1);
  second.bookmark[0].items[1].url = 'https://edited.example.org/';
  second.bookmark[0].items.push({ timestamp: 103, url: 'https://new.example.org/' });
  const a = writer(base, project(first, defaults));
  const b = writer(base, project(second, defaults));
  const { winners, conflicts } = resolve({ [deviceA]: a, [deviceB]: b });
  assert.deepEqual(apply(base, winners).bookmark[0].items, second.bookmark[0].items.slice(1));
  assert.deepEqual(conflicts, []);
});

test('concurrent edits of the same field remain recoverable until a causally later edit', () => {
  const first = copy();
  const second = copy();
  first.state.layout.title = 'first';
  second.state.layout.title = 'second';
  const a = writer(base, project(first, defaults));
  const b = writer(base, project(second, defaults));
  const resolved = resolve({ [deviceA]: a, [deviceB]: b });
  assert.equal(apply(base, resolved.winners).state.layout.title, 'second');
  assert.equal(resolved.conflicts[0][1].value, 'first');
  const edit = project(second, defaults);
  edit.state.layout.title = '';
  const later = writer(project(second, defaults), edit, 2, resolved.seen);
  const updated = resolve({ [deviceA]: later, [deviceB]: b });
  assert.equal(apply(base, updated.winners).state.layout.title, '');
  assert.deepEqual(updated.conflicts, []);
});

test('local files and transient fields stay local, including across bookmark reordering', () => {
  const local = copy();
  local.state.layout.favicon = 'data:image/png;base64,aabbcc';
  local.state.menu = true;
  local.state.header.edit = true;
  local.bookmark[0].collapse = true;
  local.bookmark[0].items[0].image = { url: 'blob:local-image' };
  const remote = project(local, defaults);
  assert.doesNotMatch(JSON.stringify(remote), /aabbcc|local-image|"collapse"|"edit"|"menu"/);
  remote.bookmark[0].items.reverse();
  const result = hydrate(local, remote);
  assert.equal(result.state.layout.favicon, local.state.layout.favicon);
  assert.equal(result.state.header.edit, true);
  assert.equal(result.bookmark[0].collapse, true);
  assert.equal(result.bookmark[0].items[1].image.url, 'blob:local-image');
  assert.equal(result.version, defaults.version);
  assert.equal(result.nightTab, true);
});

test('storage splits UTF-8 payloads, validates revisions and rejects oversized writes', async () => {
  const settings = project(copy(), defaults);
  settings.state.layout.title = '북마크 ' + randomBytes(16000).toString('base64');
  const record = writer(base, settings);
  const items = await pack(deviceA, record, {});
  assert.ok(Object.keys(items).length > 2);
  assert.ok(Object.entries(items).every(([key, value]) => Buffer.byteLength(key + JSON.stringify(value)) < 8192));
  assert.deepEqual(await unpack(items), { [deviceA]: record });
  delete items[prefix + deviceA + '/0'];
  await assert.rejects(unpack(items), /incomplete/);
  settings.state.layout.title = randomBytes(100000).toString('base64');
  await assert.rejects(pack(deviceA, writer(base, settings), {}), { code: 'quota' });
});

test('partial and incompatible records do not block healthy devices', async () => {
  const settings = project(copy(), defaults);
  settings.state.layout.title = 'healthy';
  const record = writer(base, settings);
  const healthy = await pack(deviceA, record, {}, defaults.version);
  const incompatible = await pack(deviceB, record, {}, 'different');
  const problems = new Map();
  const options = {
    version: defaults.version,
    onError: (device, error) => problems.set(device, error.message)
  };
  assert.deepEqual(await unpack({ ...healthy, ...incompatible }, options), { [deviceA]: record });
  assert.match(problems.get(deviceB), /different data schema version/);
  incompatible[prefix + deviceB + '/manifest'].version = defaults.version;
  delete incompatible[prefix + deviceB + '/0'];
  assert.deepEqual(await unpack({ ...healthy, ...incompatible }, options), { [deviceA]: record });
  assert.match(problems.get(deviceB), /incomplete/);
});

test('two controllers pull, push and recover after a failed write without resetting disabled data', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 100000 });
  const jobs = new Map();
  const setTimer = (callback, delay) => {
    const id = Symbol();
    jobs.set(id, { callback, time: Date.now() + delay });
    return id;
  };
  const clearTimer = id => jobs.delete(id);
  const cloud = {};
  const locks = { request: async (_, action) => action() };
  const listeners = [];
  let rejectWrites = false;
  const areas = {
    get: async () => structuredClone(cloud),
    set: async items => {
      if (rejectWrites) throw new Error('offline');
      Object.assign(cloud, structuredClone(items));
      for (const listener of listeners) listener(items, 'sync');
    }
  };

  function device(initial = copy(), { rejectBackup = () => false } = {}) {
    let snapshot = initial;
    let controller;
    const values = new Map();
    const local = {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => {
        if (rejectBackup(key)) throw new DOMException('Device storage full', 'QuotaExceededError');
        values.set(key, value);
      },
      removeItem: key => values.delete(key),
      get length() { return values.size; },
      key: index => [...values.keys()][index]
    };
    const start = () => {
      controller = createCloudSync({
        local, area: areas, changes: { addListener: listener => listeners.push(listener) },
        locks, defaults, setTimer, clearTimer, busy: () => false,
        read: () => snapshot, write: next => { snapshot = next; },
        reload: start
      });
    };
    start();
    return {
      get sync() { return controller; },
      get snapshot() { return snapshot; },
      reset: () => {
        controller.reset();
        snapshot = copy();
        start();
      },
      change: (key, value) => {
        const next = structuredClone(snapshot);
        next.state.layout[key] = value;
        snapshot = controller.save(next);
      }
    };
  }

  async function step(milliseconds = 5000) {
    t.mock.timers.tick(milliseconds);
    for (const [id, job] of [...jobs]) {
      if (job.time <= Date.now() && jobs.delete(id)) await job.callback();
    }
  }

  const initial = copy();
  initial.state.layout.title = 'existing';
  initial.state.layout.favicon = 'https://example.com/icon.png';
  const first = device(initial);
  first.sync.enable(true);
  await step();
  assert.equal(Object.keys(await unpack(cloud)).length, 1);
  const secondInitial = copy();
  secondInitial.state.layout.favicon = 'data:image/png;base64,' + 'a'.repeat(600000);
  const second = device(secondInitial);
  second.sync.enable(true);
  await step();
  assert.equal(second.snapshot.state.layout.title, 'existing');
  await step();
  assert.equal(second.sync.status().code, 'synced');
  assert.equal(second.snapshot.state.layout.favicon, secondInitial.state.layout.favicon);
  assert.equal(Object.keys(await unpack(cloud)).length, 1);

  rejectWrites = true;
  second.change('padding', 23);
  await step();
  assert.equal(second.snapshot.state.layout.padding, 23);
  assert.equal(second.sync.status().code, 'error');
  first.change('width', 65);
  rejectWrites = false;
  await step(35000);
  await step();
  await step();
  await step();
  assert.equal(first.snapshot.state.layout.padding, 23);
  assert.equal(second.snapshot.state.layout.width, 65);

  second.sync.enable(false);
  const before = structuredClone(cloud);
  second.change('title', 'local only');
  await step(35000);
  assert.deepEqual(cloud, before);
  assert.equal(second.snapshot.state.layout.title, 'local only');
  second.sync.enable(true);
  await step();
  await step();
  assert.equal(first.snapshot.state.layout.title, 'local only');

  first.change('title', 'from first');
  first.change('width', 60);
  second.change('title', 'from second');
  second.change('width', 70);
  for (let round = 0; round < 5; round++) await step();
  const winner = first.snapshot.state.layout.title;
  assert.equal(second.snapshot.state.layout.title, winner);
  const recovery = first.sync.conflictFiles().filter(key => !key.endsWith('.previous'));
  assert.equal(recovery.length, 1);
  const secondBackups = second.sync.conflictFiles().filter(key => !key.endsWith('.previous'));
  assert.equal(secondBackups.length, 1);
  assert.ok(second.sync.conflict(secondBackups[0]).length < 10000);
  const restored = JSON.parse(first.sync.conflict(recovery.at(-1)));
  assert.equal(restored.nightTab, true);
  assert.equal(restored.state.layout.title, winner === 'from first' ? 'from second' : 'from first');
  const backup = recovery.at(-1);
  first.sync.removeBackup(backup);
  await step();
  assert.ok(!first.sync.conflictFiles().includes(backup));

  first.change('title', 'resolved');
  first.change('width', 75);
  for (let round = 0; round < 4; round++) await step();
  assert.equal(second.sync.status().code, 'synced');
  assert.ok(second.sync.conflictFiles().some(key => key.endsWith('.previous')));

  const savedCloud = structuredClone(cloud);
  for (const enabled of [true, false]) {
    second.sync.enable(enabled);
    second.reset();
    assert.equal(second.sync.status().enabled, false);
    assert.equal(second.snapshot.state.layout.title, '');
    await step();
    assert.deepEqual(cloud, savedCloud);
    second.sync.enable(true);
    await step();
    await step();
    assert.equal(second.snapshot.state.layout.title, 'resolved');
    assert.deepEqual(cloud, savedCloud);
  }

  const customized = copy();
  customized.state.layout.title = 'customized';
  const third = device(customized);
  third.sync.enable(true);
  await step();
  assert.equal(third.sync.status().code, 'choose');
  assert.deepEqual(cloud, savedCloud);
  third.sync.chooseInitial('cloud');
  await step();
  await step();
  assert.equal(third.snapshot.state.layout.title, 'resolved');
  assert.equal(JSON.parse(third.sync.conflict(third.sync.conflictFiles()[0])).state.layout.title, 'customized');

  const fourth = device(customized);
  fourth.sync.enable(true);
  await step();
  assert.equal(fourth.sync.status().code, 'choose');
  fourth.sync.chooseInitial('device');
  for (let round = 0; round < 4; round++) await step();
  assert.equal(first.snapshot.state.layout.title, 'customized');
  assert.equal(fourth.snapshot.state.layout.padding, 23);

  let full = true;
  const fifth = device(copy(), { rejectBackup: key => full && key.endsWith('.previous') });
  fifth.sync.enable(true);
  await step();
  assert.equal(fifth.sync.status().code, 'localQuota');
  assert.equal(fifth.snapshot.state.layout.title, '');
  full = false;
  await step(35000);
  await step();
  assert.equal(fifth.snapshot.state.layout.title, 'customized');
});

test('bookmark reverse history retains order and restores the inputs for existing merges', () => {
  const previous = bookmarks(100);
  const current = editBookmarks(previous, 1);
  const record = bookmarkRecord(previous, current);
  const edited = structuredClone(previous);
  edited[6].items[0].display.name.text = 'Independent edit';
  const concurrent = bookmarkRecord(previous, edited);
  const compact = JSON.parse(JSON.stringify(encodeHistory(record)));

  assert.deepEqual(decodeHistory(compact), record);
  assert.deepEqual(decodeHistory(encodeHistory(bookmarkRecord(previous, editBookmarks(previous, 1, true)))),
    bookmarkRecord(previous, editBookmarks(previous, 1, true)));
  const expected = resolve({ [deviceA]: record, [deviceB]: concurrent });
  const restored = resolve({ [deviceA]: decodeHistory(compact), [deviceB]: concurrent });
  assert.deepEqual(restored, expected);
  assert.deepEqual(restored.conflicts, []);
  assert.equal(restored.winners[0][1].value[6].items[0].display.name.text, 'Independent edit');

  const competing = structuredClone(previous);
  competing[0].items[0].display.name.text = 'Competing title';
  const conflict = bookmarkRecord(previous, competing);
  assert.deepEqual(
    resolve({ [deviceA]: decodeHistory(compact), [deviceB]: conflict }),
    resolve({ [deviceA]: record, [deviceB]: conflict })
  );
  assert.equal(resolve({ [deviceA]: record, [deviceB]: conflict }).conflicts.length, 1);
});

test('an offline 7.6.0 writer would lose the shared merge base if a patch were published', async () => {
  const previous = bookmarks(100);
  const earlier = bookmarkRecord(previous, editBookmarks(previous, 1));
  const offline = structuredClone(previous);
  offline[7].items[0].url = 'https://example.net/offline';
  const returning = bookmarkRecord(previous, offline);

  for (const manifestVersion of [undefined, version]) {
    const originalItems = await pack(deviceA, earlier, {}, manifestVersion);
    // A fresh reader and an existing 7.6.0 writer can still exchange legacy records.
    const original = await unpack(originalItems, { version });
    assert.deepEqual(decodeHistory(original[deviceA]), earlier);
    const returningItems = await pack(deviceB, returning, originalItems, version);
    const records = await unpack({ ...originalItems, ...returningItems }, { version });
    assert.deepEqual(resolve(records).conflicts, []);
  }

  // The 7.6.0 wire validator accepts unknown fields. A patch in place of
  // the previous array would look valid but change the merge result.
  const candidate = await compareHistory(deviceA, earlier, {}, version);
  assert.ok(candidate.patchBytes < candidate.legacyBytes);
  const compactRecords = await unpack(candidate.patch, { version });
  assert.equal(resolve({ ...compactRecords, [deviceB]: returning }).conflicts.length, 1);
  assert.equal(resolve({ [deviceA]: decodeHistory(compactRecords[deviceA]), [deviceB]: returning })
    .conflicts.length, 0);

  const broken = { ...candidate.patch, [prefix + deviceA + '/0']: 'AAAA' };
  const returningItems = await pack(deviceB, returning, {}, version);
  const failures = [];
  const healthy = await unpack({ ...broken, ...returningItems }, {
    version,
    onError: writer => failures.push(writer)
  });
  assert.deepEqual(failures, [deviceA]);
  assert.deepEqual(healthy, { [deviceB]: returning });
});

test('history comparison falls back to the legacy gzip when it is smaller', async () => {
  const previous = [{ name: { text: 'Group' }, items: [{ timestamp: 1 }] }];
  const current = [{ name: { text: 'New' }, items: [{ timestamp: 2 }] }];
  const record = bookmarkRecord(previous, current);
  const comparison = await compareHistory(deviceA, record, {}, version);
  assert.ok(comparison.legacyBytes <= comparison.patchBytes);
  assert.deepEqual(comparison.selected, comparison.legacy);

  assert.throws(
    () => restorePrevious([], ['array', [[0, null]]]),
    /Invalid reverse patch index/
  );
});

test('date Locale mode uses native ordering, literals, and localized month and weekday names', () => {
  const date = new Date(2026, 11, 6, 12);
  const settings = {
    localization: { mode: 'locale', locale: '' },
    year: { show: true },
    month: { show: true, display: 'number' },
    date: { show: true },
    day: { show: false },
    separator: { show: true }
  };
  const render = system => localeDateParts(date, settings, system).map(part => part.value).join('');
  assert.equal(render(['ko-KR']), '2026. 12. 6.');
  assert.equal(render(['en-US']), '12/6/2026');
  assert.equal(render(['en-GB']), '06/12/2026');
  assert.equal(render(['ja-JP']), '2026/12/6');

  settings.localization.locale = 'en-GB';
  settings.month = { show: true, display: 'word', length: 'long' };
  settings.day = { show: true, display: 'word', length: 'short' };
  assert.equal(render(['en-US']), 'Sun, 6 December 2026');
  settings.localization.locale = 'bad_locale';
  assert.match(render(['ja-JP']), /12月.*日/);
  settings.localization.locale = 'zz-ZZ';
  assert.match(render(['ko-KR']), /12월.*일/);

  settings.year.show = false;
  settings.month.show = false;
  settings.day.show = false;
  assert.equal(render(['ko-KR']), '6일');
  settings.date.show = false;
  assert.equal(render(['ko-KR']), '');
});

test('hiding Locale separators preserves date units and only accents punctuation', () => {
  const date = new Date(2026, 11, 6, 12);
  const settings = {
    localization: { mode: 'locale', locale: '' },
    year: { show: true },
    month: { show: true, display: 'word', length: 'long' },
    date: { show: true },
    day: { show: true, display: 'word', length: 'long' },
    separator: { show: false }
  };
  const parts = locale => localeDateParts(date, settings, [locale]);
  const render = locale => parts(locale).map(part => part.value).join('');
  assert.equal(render('ko-KR'), '2026년 12월 6일 일요일');
  assert.equal(render('ja-JP'), '2026年12月6日日曜日');
  assert.equal(render('en-US'), 'Sunday December 6 2026');

  settings.year.show = false;
  settings.month.show = false;
  settings.day.show = false;
  assert.equal(render('ko-KR'), '6일');
  assert.equal(render('ja-JP'), '6日');

  settings.separator.show = true;
  assert.ok(!parts('ko-KR').some(isDateSeparator));
  settings.year.show = true;
  settings.month = { show: true, display: 'number' };
  assert.deepEqual(parts('ko-KR').filter(isDateSeparator).map(part => part.value), ['. ', '. ', '.']);
});

test('date localization sync uses the same default on new devices and imported data', async () => {
  const fresh = copy();
  fresh.state.header.date = { format: 'date-month', localization: { mode: 'locale', locale: '' } };
  const base = project(fresh, fresh);
  const imported = structuredClone(fresh);
  delete imported.state.header.date.localization;
  assert.deepEqual(project(imported, fresh), base);
  state.set.restore.setup(JSON.parse(JSON.stringify(imported)));
  assert.deepEqual(state.get.current().header.date.localization, { mode: 'locale', locale: '' });
  assert.equal(state.get.current().header.date.format, 'date-month');

  const custom = structuredClone(fresh);
  custom.state.header.date.localization = { mode: 'custom', locale: 'ko-KR' };
  const record = writer(base, project(custom, fresh));
  const cloud = await pack(deviceA, record, {});
  const merged = apply(base, resolve(await unpack(cloud)).winners);
  const second = hydrate(fresh, merged);
  assert.deepEqual(second.state.header.date.localization, { mode: 'custom', locale: 'ko-KR' });

  second.state.header.date.localization = { mode: 'locale', locale: '' };
  assert.deepEqual(diff(merged, project(second, fresh)), [[
    JSON.stringify(['state', 'header', 'date', 'localization']),
    { value: { mode: 'locale', locale: '' } }
  ]]);
});

test('importing a header without date settings restores only the missing date defaults', () => {
  const defaults = state.get.default();
  const imported = { ...copy(), state: defaults };
  imported.state.header.order = ['search', 'date', 'clock', 'toolbar'];
  delete imported.state.header.date;

  state.set.restore.setup(imported);
  assert.deepEqual(state.get.current().header.date, state.get.default().header.date);
  assert.deepEqual(state.get.current().header.order, imported.state.header.order);
  assert.equal(imported.state.header.date, undefined);

  const fresh = { ...copy(), state: state.get.default() };
  assert.deepEqual(project(imported, fresh).state.header.date, project(fresh, fresh).state.header.date);
});

test('split pairs survive JSON and Cloud Sync and discard invalid or moved peers', async () => {
  const snapshot = copy();
  snapshot.bookmark[0].items.push({ timestamp: 103, url: 'https://example.net/' });
  const group = snapshot.bookmark[0];
  setSplitPartner(group, group.items[0], '102');
  const backup = JSON.parse(JSON.stringify(snapshot));
  const projected = project(backup, defaults);
  const data = await pack(deviceA, writer(base, projected), {});
  const received = hydrate(copy(), apply(base, resolve(await unpack(data)).winners));
  assert.deepEqual(received.bookmark[0].splitPairs, { 101: '102' });

  const [first, second] = received.bookmark[0].items;
  received.bookmark[0].items.splice(1, 1);
  received.bookmark.push({ name: { text: 'Elsewhere' }, items: [second] });
  assert.equal(project(received, defaults).bookmark[0].splitPairs, undefined);
  assert.equal(hydrate(copy(), { state: received.state, bookmark: received.bookmark }).bookmark[0].splitPairs, undefined);
  assert.equal(splitPartner(received.bookmark[0], first), undefined);

  group.items.push({ timestamp: 102 });
  assert.deepEqual(splitCandidates(group, group.items[0]).map(item => item.timestamp), [103]);
  pruneSplitPairs(group);
  assert.equal(group.splitPairs, undefined);
});

test('offline split changes preserve other pairs and accept a remote bookmark reorder after backup restore', async () => {
  const snapshot = copy();
  const group = snapshot.bookmark[0];
  group.items.push(...[103, 104, 105, 106, 107].map(timestamp => ({
    timestamp, url: `https://example.net/${timestamp}`
  })));
  setSplitPartner(group, group.items[0], '104');
  setSplitPartner(group, group.items[2], '106');

  const restored = hydrate(copy(), JSON.parse(JSON.stringify(snapshot)));
  const before = project(restored, defaults);
  assert.deepEqual(before.bookmark[0].splitPairs, { 101: '104', 103: '106' });

  const online = structuredClone(restored);
  const onlineItems = online.bookmark[0].items;
  const [moved] = onlineItems.splice(6, 1);
  onlineItems.unshift(moved);
  const onlineRecord = writer(before, project(online, defaults));

  const offline = structuredClone(restored);
  const offlineGroup = offline.bookmark[0];
  setSplitPartner(offlineGroup, offlineGroup.items[0], null);
  assert.deepEqual(offlineGroup.splitPairs, { 103: '106' });
  setSplitPartner(offlineGroup, offlineGroup.items[0], '105');
  const offlineRecord = writer(before, project(offline, defaults));

  const onlineData = await pack(deviceA, onlineRecord, {});
  const offlineData = await pack(deviceB, offlineRecord, {});
  for (const stored of [{ ...onlineData, ...offlineData }, { ...offlineData, ...onlineData }]) {
    const { winners, conflicts } = resolve(await unpack(stored));
    assert.deepEqual(conflicts, []);
    const merged = hydrate(copy(), apply(before, winners)).bookmark[0];
    assert.deepEqual(merged.splitPairs, { 101: '105', 103: '106' });
    assert.deepEqual(merged.items.map(item => item.timestamp), [107, 101, 102, 103, 104, 105, 106]);
  }
});

test('overlapping concurrent split pair edits keep the alternative available for recovery', () => {
  const [a, b, c, d, e] = [1, 2, 3, 4, 5].map(offset => String(1765000000000 + offset));
  const snapshot = copy();
  snapshot.bookmark[0].items = [a, b, c, d, e].map(timestamp => ({ timestamp }));
  snapshot.bookmark[0].splitPairs = { [a]: b };
  const before = project(snapshot, defaults);
  const left = structuredClone(before);
  const right = structuredClone(before);
  left.bookmark[0].splitPairs[d] = c;
  right.bookmark[0].splitPairs[c] = e;

  const records = { [deviceA]: writer(before, left), [deviceB]: writer(before, right) };
  for (const incoming of [records, Object.fromEntries(Object.entries(records).reverse())]) {
    const { winners, conflicts } = resolve(incoming);
    assert.deepEqual(apply(before, winners).bookmark[0].splitPairs, right.bookmark[0].splitPairs);
    assert.deepEqual(apply(before, conflicts).bookmark[0].splitPairs, left.bookmark[0].splitPairs);
    assert.equal(conflicts.length, 1);
  }

  const independentEdit = structuredClone(before);
  independentEdit.bookmark[0].splitPairs = { [b]: a };
  const independent = resolve({ [deviceA]: writer(before, left), [deviceB]: writer(before, independentEdit) });
  assert.deepEqual(apply(before, independent.winners).bookmark[0].splitPairs, { [b]: a, [d]: c });
  assert.equal(independent.conflicts.length, 0);
});

test('only changed settings and the new saved tab group are sent and can be restored together', async () => {
  const snapshot = copy();
  snapshot.state.language = 'ko';
  snapshot.bookmark[0].items.push({
    timestamp: 103,
    url: 'https://example.net/',
    savedTabGroup: {
      title: 'Research',
      units: [
        [{ url: 'https://example.net/' }, { url: 'https://example.org/right' }],
        [{ url: 'https://example.com/notes' }]
      ]
    }
  });
  const backup = JSON.parse(JSON.stringify(snapshot));
  assert.deepEqual(hydrate(copy(), backup).bookmark, snapshot.bookmark);
  const record = writer(base, project(snapshot, defaults));
  assert.deepEqual(Object.keys(record.fields).sort(), ['["bookmark"]', '["state","language"]']);
  const remote = await unpack(await pack(deviceA, record, {}));
  const restored = hydrate(copy(), apply(base, resolve(remote).winners));
  assert.equal(restored.state.language, 'ko');
  assert.deepEqual(restored.bookmark, snapshot.bookmark);
});

test('editing a saved tab group preserves tile identity and merges an independent remote edit', async () => {
  const before = copy();
  const [left, right, standAlone] = ['left', 'right', 'standalone'].map(path => 'https://example.net/' + path);
  const original = composeTabGroup('Work', [[left, right], [standAlone]]);
  Object.assign(before.bookmark[0].items[0], { url: left, savedTabGroup: original });

  const edited = structuredClone(before);
  const tile = edited.bookmark[0].items[0];
  tile.savedTabGroup = composeTabGroup('Research', [[standAlone, right]]);
  tile.url = standAlone;
  const other = structuredClone(before);
  other.bookmark[0].items[1].url = 'https://example.org/updated';

  const baseline = project(before, defaults);
  const a = writer(baseline, project(edited, defaults));
  const b = writer(baseline, project(other, defaults));
  const records = await unpack({ ...await pack(deviceA, a, {}), ...await pack(deviceB, b, {}) });
  const merged = hydrate(before, apply(baseline, resolve(records).winners));
  const restored = JSON.parse(JSON.stringify(merged));
  assert.deepEqual(restored.bookmark[0].items, [tile, other.bookmark[0].items[1]]);
  assert.deepEqual(before.bookmark[0].items[0].savedTabGroup, original);
});

test('an oversized saved tab group hits the sync quota without mutating its local snapshot', async () => {
  const snapshot = copy();
  const urls = Array.from({ length: 140 }, () => 'https://example.com/' + randomBytes(1024).toString('hex'));
  const saved = {
    timestamp: 103,
    url: urls[0],
    savedTabGroup: { title: 'Large group', units: urls.map(url => [{ url }]) }
  };
  snapshot.bookmark[0].items.push(saved);
  const before = structuredClone(snapshot);
  const record = writer(base, project(snapshot, defaults));
  await assert.rejects(pack(deviceA, record, {}), { code: 'quota' });
  assert.deepEqual(snapshot, before);
});

test('Locale header formats date and time together using native order and three standard lengths', () => {
  const current = new Date(2026, 11, 7, 15, 5, 9);
  const { date, clock } = state.get.default().header;
  date.year.show = true;
  date.month.display = 'number';
  clock.second.show = true;
  for (const locale of ['ko-KR', 'en-GB', 'en-US', 'ja-JP']) {
    date.localization.locale = locale;
    const fields = { calendar: 'gregory', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric' };
    assert.deepEqual(localeDateParts(current, date, undefined, clock), new Intl.DateTimeFormat(locale, fields).formatToParts(current));
    for (const style of ['short', 'medium', 'long']) {
      date.localization.style = style;
      const options = { calendar: 'gregory', dateStyle: style, timeStyle: 'medium' };
      assert.deepEqual(localeDateParts(current, date, undefined, clock), new Intl.DateTimeFormat(locale, options).formatToParts(current));
    }
    delete date.localization.style;
  }

  date.localization = { mode: 'locale', locale: 'ko-KR', style: 'short' };
  const hiddenClock = { hour: { show: false }, minute: { show: false }, second: { show: false } };
  assert.deepEqual(localeDateParts(current, date, undefined, hiddenClock), localeDateParts(current, date));
  date.localization.style = 'long';
  clock.second.show = false;
  const longParts = localeDateParts(current, date, undefined, clock);
  assert.deepEqual(longParts, new Intl.DateTimeFormat('ko-KR', {
    calendar: 'gregory', dateStyle: 'long', timeStyle: 'short'
  }).formatToParts(current));
  assert.equal(longParts.some(part => ['second', 'timeZoneName'].includes(part.type)), false);
  for (const field of ['year', 'month', 'date', 'day']) date[field].show = false;
  assert.deepEqual(localeDateParts(current, date, undefined, clock),
    new Intl.DateTimeFormat('ko-KR', { calendar: 'gregory', timeStyle: 'short' }).formatToParts(current));
  assert.deepEqual(localeDateParts(current, date, undefined, hiddenClock), []);
});

test('a fresh empty bookmark list pulls an existing cloud list without publishing the empty default', async () => {
  const emptyDefaults = { ...copy(), bookmark: [] };
  let snapshot = structuredClone(emptyDefaults);
  const incoming = writer(project(emptyDefaults, emptyDefaults), project(copy(), emptyDefaults));
  const storage = await pack(deviceA, incoming, {}, emptyDefaults.version);
  const journal = new Map();
  let scheduled;
  let cloudWrites = 0;
  let reloads = 0;
  const sync = createCloudSync({
    defaults: emptyDefaults,
    local: {
      getItem: key => journal.get(key) ?? null,
      setItem: (key, value) => journal.set(key, value)
    },
    area: {
      get: async () => storage,
      set: async () => { cloudWrites++; }
    },
    changes: { addListener() {} },
    locks: { request: async (_, action) => action() },
    read: () => snapshot,
    write: next => { snapshot = next; },
    busy: () => false,
    reload: () => { reloads++; },
    setTimer: callback => { scheduled = callback; },
    clearTimer: () => { scheduled = undefined; }
  });

  assert.deepEqual(snapshot.bookmark, []);
  sync.enable(true);
  await scheduled();
  assert.deepEqual(snapshot.bookmark, defaults.bookmark);
  assert.equal(cloudWrites, 0);
  assert.equal(reloads, 1);
  assert.deepEqual(await unpack(storage, { version: emptyDefaults.version }), { [deviceA]: incoming });
});

function mockStartup({
  defaults, snapshot = structuredClone(defaults), autoEnable, metadata, online,
  get = async () => ({}), locks = { request: async (_, action) => action() }
}) {
  const metaKey = 'nightTab.cloudSync.v1';
  const journal = new Map();
  if (metadata !== undefined) journal.set(metaKey, JSON.stringify(metadata));
  let scheduled;
  let cloudWrites = 0;
  const sync = createCloudSync({
    defaults,
    autoEnable,
    online,
    local: {
      getItem: key => journal.get(key) ?? null,
      setItem: (key, value) => journal.set(key, value)
    },
    area: {
      get,
      set: async () => { cloudWrites++; }
    },
    changes: { addListener() {} },
    locks,
    read: () => snapshot,
    write: next => { snapshot = next; },
    busy: () => false,
    reload: () => {},
    setTimer: callback => { scheduled = callback; },
    clearTimer: () => { scheduled = undefined; }
  });
  return {
    sync,
    snapshot: () => snapshot,
    metadata: () => JSON.parse(journal.get(metaKey) ?? null),
    cloudWrites: () => cloudWrites,
    hasScheduled: () => Boolean(scheduled),
    run: () => scheduled()
  };
}

test('sync activity starts inside the lock and clears when the read fails or sync is disabled', async () => {
  let enterLock;
  let finishRead;
  let failRead;
  const app = mockStartup({
    defaults,
    autoEnable: true,
    locks: { request: (_, action) => new Promise(resolve => {
      enterLock = () => resolve(action());
    }) },
    get: () => new Promise((resolve, reject) => {
      finishRead = resolve;
      failRead = reject;
    })
  });
  const activity = [];
  app.sync.events.addEventListener('status', () => activity.push(app.sync.status().active));

  assert.equal(app.sync.status().active, false);
  const failed = app.run();
  assert.equal(app.sync.status().active, false);
  enterLock();
  assert.equal(app.sync.status().active, true);
  failRead(new Error('Read failed'));
  await failed;
  assert.equal(app.sync.status().code, 'error');
  assert.equal(app.hasScheduled(), true);
  assert.equal(app.sync.status().active, false);

  const disabled = app.run();
  enterLock();
  assert.equal(app.sync.status().active, true);
  app.sync.enable(false);
  assert.equal(app.sync.status().active, false);
  finishRead({});
  await disabled;
  assert.equal(app.sync.status().code, 'off');
  assert.equal(app.sync.status().active, false);
  assert.deepEqual(activity, [true, false, false, true, false]);
});

test('sync activity clears when setup waits for a choice and stays off during an offline read', async () => {
  const initial = copy();
  initial.state.layout.title = 'Local title';
  const remote = copy();
  remote.state.layout.title = 'Cloud title';
  const storage = await pack(deviceA, writer(project(defaults, defaults), project(remote, defaults)), {}, defaults.version);
  let online = true;
  let finishRead;
  const app = mockStartup({
    defaults,
    snapshot: initial,
    autoEnable: true,
    online: () => online,
    get: () => new Promise(resolve => { finishRead = resolve; })
  });
  const choosing = app.run();
  assert.equal(app.sync.status().active, true);
  finishRead(storage);
  await choosing;
  assert.equal(app.sync.status().code, 'choose');
  assert.equal(app.sync.status().active, false);

  online = false;
  app.sync.refresh();
  const offline = app.run();
  assert.equal(app.sync.status().active, false);
  finishRead({});
  await offline;
  assert.equal(app.sync.status().active, false);
  assert.equal(app.hasScheduled(), true);
});

test('fresh installs auto-enable and wait for the cloud when the first sync cache is offline', async () => {
  const initial = { ...copy(), bookmark: [] };
  initial.state.theme.style = state.get.default().theme.style;
  const remote = copy();
  remote.state.theme.style = 'light';
  const incoming = writer(project(initial, initial), project(remote, initial));
  const storage = await pack(deviceA, incoming, {}, initial.version);
  let connected = false;
  const app = mockStartup({
    defaults: initial,
    autoEnable: true,
    online: () => connected,
    get: async () => connected ? storage : {}
  });

  assert.equal(app.sync.status().enabled, true);
  await app.run();
  assert.equal(app.metadata().joining, true);
  assert.deepEqual(app.snapshot(), initial);
  assert.equal(app.cloudWrites(), 0);

  connected = true;
  app.sync.schedule(0);
  await app.run();
  assert.equal(app.metadata().joining, false);
  assert.deepEqual(app.snapshot().bookmark, remote.bookmark);
  assert.equal(app.snapshot().state.theme.style, 'light');
  assert.equal(app.cloudWrites(), 0);
});

test('startup leaves a legacy device without metadata and an explicitly disabled device off', () => {
  const legacy = mockStartup({ defaults, snapshot: copy(), autoEnable: false });
  assert.equal(legacy.sync.status().enabled, false);
  assert.equal(legacy.metadata(), null);
  assert.equal(legacy.hasScheduled(), false);

  const disabled = { enabled: false, writer: deviceB };
  const optedOut = mockStartup({ defaults, autoEnable: true, metadata: disabled });
  assert.equal(optedOut.sync.status().enabled, false);
  assert.deepEqual(optedOut.metadata(), disabled);
  assert.equal(optedOut.hasScheduled(), false);
});

test('the default theme follows the system and the Black preset still selects dark', () => {
  assert.equal(state.get.default().theme.style, 'system');
  assert.equal(black.style, 'dark');
});

for (const style of ['dark', 'light', 'system']) {
  test(`an existing synced ${style} theme survives startup without a cloud theme edit`, async () => {
    const initial = copy();
    initial.state.theme.style = state.get.default().theme.style;
    const saved = structuredClone(initial);
    saved.state.theme.style = style;
    const app = mockStartup({
      defaults: initial,
      snapshot: saved,
      autoEnable: false,
      metadata: {
        enabled: true,
        writer: deviceB,
        baseline: project(saved, initial)
      }
    });

    assert.equal(app.sync.status().enabled, true);
    await app.run();
    assert.equal(app.snapshot().state.theme.style, style);
    assert.equal(app.cloudWrites(), 0);
  });
}
