import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { storageBytes } from '../src/component/cloudSync/storage.mjs';
import { compareHistory, decodeHistory, encodeHistory } from './support/cloudSyncHistory.mjs';
import { bookmarkRecord, bookmarks, deviceId, editBookmarks, version } from './support/cloudSyncStorageFixture.mjs';

const limit = 102400;
const lines = [];
const variants = [
  ['일반 URL·혼합 편집', false, false],
  ['긴 URL·다양한 제목', true, false],
  ['긴 URL·대량 편집', true, true]
];

for (const [label, dense, bulk] of variants) {
  lines.push('', '### ' + label);
  lines.push('| 북마크 | 1대 | 2대 | 3대 | 4대 | 5대 |');
  lines.push('|---:|---:|---:|---:|---:|---:|');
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
    lines.push('| ' + [count, ...totals].join(' | ') + ' |');
  }
}

const report = lines.join('\n').trim() + '\n';
if (process.argv.includes('--check')) {
  const document = await readFile(new URL('../docs/cloud-sync-storage.md', import.meta.url), 'utf8');
  const resultSection = document.split('<!-- storage-benchmark:start -->')[1];
  const checked = resultSection?.split('<!-- storage-benchmark:end -->')[0]?.trim();
  assert.equal(checked, report.trim(), 'Storage benchmark results changed. Rerun the benchmark and update the table.');
} else {
  process.stdout.write(report);
}
