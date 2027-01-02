import { bookmarkDefault } from '../bookmarkDefault/index.js';
import { groupDefault } from '../groupDefault/index.js';
import { composeTabGroup } from '../savedTabGroup/model.mjs';
import { withoutSearchState } from './searchState.mjs';
import { equal } from '../cloudSync/model.mjs';

const format = 'deepNight-backup';
const clipboardPrefix = format + ':';
const sizeLimit = 8 * 1024 * 1024;
const compressedLimit = sizeLimit + 64 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export class BackupError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

function validateTree(value, depth = 0) {
  if (value === null || typeof value !== 'object') return;
  if (depth > 64) throw new BackupError('backupInvalid');
  for (const [key, child] of Object.entries(value)) {
    if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new BackupError('backupInvalid');
    validateTree(child, depth + 1);
  }
}

function versionOneDefaults(defaults) {
  // Existing v1 backups omit the original dark default. Keep the same omission
  // baseline when exporting so a system theme is recorded explicitly.
  return { ...defaults, theme: { ...defaults.theme, style: 'dark' } };
}

function compact(current, defaults) {
  return Object.fromEntries(Object.entries(current).flatMap(([key, value]) => {
    const initial = Object.hasOwn(defaults, key) ? defaults[key] : undefined;
    if (object(value) && object(initial)) {
      const nested = compact(value, initial);
      return Object.keys(nested).length ? [[key, nested]] : [];
    }
    return equal(value, initial) ? [] : [[key, value]];
  }));
}

function expand(defaults, partial) {
  const full = { ...defaults };
  for (const [key, value] of Object.entries(partial)) {
    if (object(full[key])) {
      if (!object(value)) throw new BackupError('backupInvalid');
      full[key] = expand(full[key], value);
    } else {
      const expected = full[key];
      if ((Array.isArray(expected) && !Array.isArray(value))
        || (Object.hasOwn(defaults, key) && expected != null && !Array.isArray(expected)
          && typeof value !== typeof expected)) throw new BackupError('backupInvalid');
      full[key] = value;
    }
  }
  return full;
}

function validatedBookmarks(bookmarks) {
  if (!Array.isArray(bookmarks)) throw new BackupError('backupInvalid');
  return bookmarks.map(group => {
    if (!object(group) || !Array.isArray(group.items)) throw new BackupError('backupInvalid');
    const normalized = expand(groupDefault, group);
    normalized.items = group.items.map(item => {
      if (!object(item)) throw new BackupError('backupInvalid');
      const saved = item.savedTabGroup;
      if (saved != null && saved !== false) {
        if (!object(saved) || typeof saved.title !== 'string' || !Array.isArray(saved.units)
          || !saved.units.every(unit => Array.isArray(unit)
            && unit.every(tab => object(tab) && typeof tab.url === 'string'))
          || !composeTabGroup(saved.title, saved.units.map(unit => unit.map(tab => tab.url)))) {
          throw new BackupError('backupInvalid');
        }
      } else if (typeof item.url !== 'string' || !item.url.trim()) {
        throw new BackupError('backupInvalid');
      }
      const result = expand(bookmarkDefault, item);
      if (result.timestamp != null && !Number.isFinite(result.timestamp)) throw new BackupError('backupInvalid');
      return result;
    });
    return normalized;
  });
}

export function validateRestorableBackup(snapshot, defaults, dataVersion) {
  if (snapshot?.version !== dataVersion) throw new BackupError('backupVersion');
  if (!object(snapshot.state)) throw new BackupError('backupInvalid');
  validateTree(snapshot);
  return {
    ...snapshot,
    state: expand(defaults, snapshot.state),
    bookmark: validatedBookmarks(snapshot.bookmark)
  };
}

function supportedLegacyVersion(value, current) {
  if (typeof value !== 'string' || !/^\d+\.\d+\.\d+$/.test(value)) return false;
  const supported = current.split('.').map(Number);
  for (const [index, part] of value.split('.').entries()) {
    const number = Number(part);
    if (!Number.isSafeInteger(number)) return false;
    if (number !== supported[index]) return number < supported[index];
  }
  return true;
}

function timestamp(date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  }).formatToParts(date).map(({ type, value }) => [type, value]));
  const { year, month, day, hour, minute, second } = parts;
  return {
    createdAt: `${year}-${month}-${day}T${hour}:${minute}:${second}+09:00`,
    stem: `deepNight-backup-${year}${month}${day}_${hour}${minute}${second}_KST`
  };
}

async function readBounded(stream, limit) {
  const reader = stream.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => {});
        throw new BackupError('backupTooLarge');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new Blob(chunks);
}

export async function createBackup(snapshot, defaults, date = new Date(), compress = globalThis.CompressionStream) {
  snapshot = withoutSearchState(snapshot);
  const { createdAt, stem } = timestamp(date);
  const bytes = encoder.encode(JSON.stringify({
    format, formatVersion: 1, dataVersion: snapshot.version, createdAt,
    state: compact(snapshot.state, versionOneDefaults(defaults)), bookmark: snapshot.bookmark
  }));
  if (bytes.byteLength > sizeLimit) throw new BackupError('backupTooLarge');
  const json = new Blob([bytes], { type: 'application/json' });
  const gzip = typeof compress === 'function';
  const blob = gzip ? await readBounded(json.stream().pipeThrough(new compress('gzip')), compressedLimit) : json;
  return { blob, filename: stem + (gzip ? '.json.gz' : '.json'), gzip };
}

export async function backupClipboard({ blob, gzip }) {
  if (!gzip) return blob.text();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const chunks = [];
  for (let index = 0; index < bytes.length; index += 8192) {
    chunks.push(String.fromCharCode(...bytes.subarray(index, index + 8192)));
  }
  return clipboardPrefix + btoa(chunks.join(''));
}

function readSnapshot(text, defaults, dataVersion, gzip) {
  const value = JSON.parse(text);
  if (!object(value)) throw new BackupError('backupInvalid');
  validateTree(value);
  if (value.format === format) {
    if (value.formatVersion !== 1 || value.dataVersion !== dataVersion) throw new BackupError('backupVersion');
    if (!object(value.state) || !Array.isArray(value.bookmark)
        || value.bookmark.some(group => !object(group) || !Array.isArray(group.items)
          || group.items.some(item => !object(item)))
        || typeof value.createdAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+09:00$/.test(value.createdAt)
        || !Number.isFinite(Date.parse(value.createdAt))) throw new BackupError('backupInvalid');
    validatedBookmarks(value.bookmark);
    return { nightTab: true, version: value.dataVersion, state: expand(versionOneDefaults(defaults), value.state), bookmark: value.bookmark };
  }
  if (!gzip && (value.nightTab || value.nighttab)) {
    if (!supportedLegacyVersion(value.version, dataVersion)) throw new BackupError('backupVersion');
    if (value.version === dataVersion) validateRestorableBackup(value, defaults, dataVersion);
    return value;
  }
  throw new BackupError('backupInvalid');
}

export async function readBackup(source, defaults, dataVersion, decompress = globalThis.DecompressionStream) {
  let gzip = false;
  try {
    let bytes;
    if (typeof source === 'string') {
      const text = source.trim();
      const encoded = text.startsWith(clipboardPrefix) ? text.slice(clipboardPrefix.length) : text;
      if (text.startsWith(clipboardPrefix) || text.startsWith('H4sI')) {
        gzip = true;
        if (encoded.length > Math.ceil(compressedLimit / 3) * 4) throw new BackupError('backupTooLarge');
        bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
      } else {
        if (text.length > sizeLimit || encoder.encode(text).byteLength > sizeLimit) throw new BackupError('backupTooLarge');
        return readSnapshot(text, defaults, dataVersion, false);
      }
    } else {
      if (source.size > compressedLimit) throw new BackupError('backupTooLarge');
      bytes = new Uint8Array(await source.arrayBuffer());
    }
    const hasGzipHeader = bytes[0] === 0x1f && bytes[1] === 0x8b;
    if (gzip && !hasGzipHeader) throw new BackupError('backupGzip');
    gzip = hasGzipHeader;
    if (gzip) {
      if (typeof decompress !== 'function') throw new BackupError('backupUnavailable');
      const stream = new Blob([bytes]).stream().pipeThrough(new decompress('gzip'));
      const decompressed = await readBounded(stream, sizeLimit);
      bytes = new Uint8Array(await decompressed.arrayBuffer());
    }
    if (bytes.byteLength > sizeLimit) throw new BackupError('backupTooLarge');
    return readSnapshot(decoder.decode(bytes), defaults, dataVersion, gzip);
  } catch (error) {
    if (error instanceof BackupError) throw error;
    throw new BackupError(gzip ? 'backupGzip' : 'backupInvalid');
  }
}
