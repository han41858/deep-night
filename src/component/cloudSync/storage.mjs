import { validRecord } from './model.mjs';

export const prefix = 'nighttab-sync-v1/';
const chunkSize = 7000;
const encoder = new TextEncoder();
const maxBytes = 102400;
const maxItems = 512;

async function digest(bytes) {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function transform(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

export async function encodeStorageItems(writer, record, storage, version) {
  const bytes = await transform(encoder.encode(JSON.stringify(record)), new CompressionStream('gzip'));
  let base64 = '';
  for (const byte of bytes) base64 += String.fromCharCode(byte);
  base64 = btoa(base64);
  const chunks = base64.match(new RegExp('.{1,' + chunkSize + '}', 'g'));
  const key = prefix + writer + '/';
  const previous = storage[key + 'manifest'];
  const items = { [key + 'manifest']: { count: chunks.length, hash: await digest(bytes), ...(version ? { version } : {}) } };
  chunks.forEach((chunk, index) => { items[key + index] = chunk; });
  // Clear obsolete pieces in the same write as the manifest.
  for (let index = chunks.length; index < Math.min(previous?.count ?? 0, 15); index++) {
    items[key + index] = '';
  }
  return items;
}

export function storageBytes(items) {
  return Object.entries(items).reduce((total, [name, value]) =>
    total + encoder.encode(name + JSON.stringify(value)).length, 0);
}

export async function pack(writer, record, storage, version) {
  const items = await encodeStorageItems(writer, record, storage, version);
  const combined = { ...storage, ...items };
  const size = storageBytes(combined);
  if (size > maxBytes || Object.keys(combined).length > maxItems) {
    const error = new Error('Chrome Sync storage quota exceeded');
    error.code = 'quota';
    throw error;
  }
  return items;
}

export async function unpack(storage, { version, onError } = {}) {
  const records = {};
  for (const [key, manifest] of Object.entries(storage)) {
    const writer = key.slice(prefix.length, -'/manifest'.length);
    if (!key.startsWith(prefix) || !key.endsWith('/manifest') || !/^[a-f0-9-]{36}$/.test(writer)) continue;
    try {
      if (manifest?.version && version && manifest.version !== version) {
        throw new Error('A Cloud Sync device uses a different data schema version');
      }
      records[writer] = await readRecord(key, manifest, storage);
    } catch (error) {
      if (!onError) throw error;
      onError(writer, error);
    }
  }
  return records;
}

async function readRecord(key, manifest, storage) {
  if (!Number.isInteger(manifest?.count) || manifest.count < 1 || manifest.count > 15) {
    throw new Error('Invalid Cloud Sync manifest');
  }
  const chunks = Array.from({ length: manifest.count }, (_, index) =>
    storage[key.slice(0, -'manifest'.length) + index]);
  if (!chunks.every(chunk => typeof chunk === 'string' && chunk.length > 0)) {
    throw new Error('Cloud Sync data is incomplete');
  }
  const bytes = Uint8Array.from(atob(chunks.join('')), character => character.charCodeAt(0));
  if (await digest(bytes) !== manifest.hash) throw new Error('Cloud Sync data is incomplete');
  const json = await transform(bytes, new DecompressionStream('gzip'));
  const record = JSON.parse(new TextDecoder().decode(json));
  if (!validRecord(record)) throw new Error('Invalid Cloud Sync record');
  return record;
}
