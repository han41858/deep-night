import assert from 'node:assert/strict';
import { storageBytes } from '../src/component/cloudSync/storage.mjs';
import { compareHistory, decodeHistory, encodeHistory } from './support/cloudSyncHistory.mjs';
import { bookmarkRecord, bookmarks, deviceId, editBookmarks, version } from './support/cloudSyncStorageFixture.mjs';

const limit = 102400;
const variants = [
  ['일반 URL·혼합 편집', false, false],
  ['긴 URL·다양한 제목', true, false],
  ['긴 URL·대량 편집', true, true]
];

for (const [label, dense, bulk] of variants) {
  console.log('\n### ' + label);
  console.log('| 북마크 | 1대 | 2대 | 3대 | 4대 | 5대 |');
  console.log('|---:|---:|---:|---:|---:|---:|');
  for (const count of [100, 300, 600, 1000]) {
    const baseline = bookmarks(count, { dense });
    const totals = [];
    const legacyStorage = {};
    const selectedStorage = {};
    for (let device = 1; device <= 5; device++) {
      const record = bookmarkRecord(baseline, editBookmarks(baseline, device, bulk));
      assert.deepEqual(decodeHistory(encodeHistory(record)), record);
      const writer = deviceId(device);
      const result = await compareHistory(writer, record, {}, version);
      Object.assign(legacyStorage, result.legacy);
      Object.assign(selectedStorage, result.selected);
      const before = storageBytes(legacyStorage);
      const after = storageBytes(selectedStorage);
      totals.push(before + (before > limit ? '†' : '') + ' → ' + after + (after > limit ? '†' : ''));
    }
    console.log('| ' + [count, ...totals].join(' | ') + ' |');
  }
}
