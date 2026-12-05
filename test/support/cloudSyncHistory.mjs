import { equal } from '../../src/component/cloudSync/model.mjs';
import { encodeStorageItems, storageBytes } from '../../src/component/cloudSync/storage.mjs';

// Experimental encoding only. A 7.6.0 reader would interpret a record
// without an array-valued previous field as having no merge base.
const fieldPath = '["bookmark"]';
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function identity(value) {
  if (!isObject(value)) return undefined;
  if (value.timestamp != null) return 'bookmark:' + value.timestamp;
  if (Array.isArray(value.items)) return 'group:' + value.name?.text;
}

function uniquePositions(items) {
  const positions = new Map();
  for (const [index, item] of items.entries()) {
    const key = identity(item);
    if (key !== undefined) positions.set(key, positions.has(key) ? -1 : index);
  }
  return positions;
}

function patchArray(current, previous) {
  const positions = uniquePositions(current);
  const previousPositions = uniquePositions(previous);
  return previous.map((value, index) => {
    const key = identity(value);
    const source = previousPositions.get(key) === -1 ? -1 : positions.get(key) ?? -1;
    if (source !== -1) return [source, reversePatch(current[source], value)];
    if (index < current.length && identity(current[index]) === key) {
      return [index, reversePatch(current[index], value)];
    }
    return [-1, value];
  });
}

export function reversePatch(current, previous) {
  if (equal(current, previous)) return null;
  if (Array.isArray(current) && Array.isArray(previous)) {
    return ['array', patchArray(current, previous)];
  }
  if (isObject(current) && isObject(previous)) {
    const removed = Object.keys(current).filter(key => !Object.hasOwn(previous, key));
    const writes = Object.entries(previous)
      .filter(([key, value]) => !Object.hasOwn(current, key) || !equal(current[key], value))
      .map(([key, value]) => [key, reversePatch(current[key], value)]);
    return ['object', removed, writes];
  }
  return ['replace', previous];
}

export function restorePrevious(current, patch) {
  if (patch === null) return structuredClone(current);
  if (!Array.isArray(patch)) throw new Error('Invalid reverse patch');

  const [kind, data, writes] = patch;
  if (kind === 'replace' && patch.length === 2) return structuredClone(data);
  if (kind === 'array' && Array.isArray(current) && Array.isArray(data)) {
    return data.map(entry => {
      if (!Array.isArray(entry) || entry.length !== 2) throw new Error('Invalid reverse patch entry');
      const [index, change] = entry;
      if (index === -1) return structuredClone(change);
      if (!Number.isInteger(index) || index < 0 || index >= current.length) {
        throw new Error('Invalid reverse patch index');
      }
      return restorePrevious(current[index], change);
    });
  }
  if (kind === 'object' && isObject(current) && Array.isArray(data) && Array.isArray(writes)) {
    const entries = new Map(Object.entries(structuredClone(current)));
    for (const key of data) entries.delete(key);
    for (const [key, change] of writes) {
      const value = Object.hasOwn(current, key) ? current[key] : undefined;
      entries.set(key, restorePrevious(value, change));
    }
    return Object.fromEntries(entries);
  }
  throw new Error('Invalid reverse patch');
}

export function encodeHistory(record) {
  const field = record.fields[fieldPath];
  if (!Array.isArray(field?.previous) || !Array.isArray(field.value)) return record;
  const { previous, ...current } = field;
  return {
    ...record,
    fields: {
      ...record.fields,
      [fieldPath]: { ...current, previousPatch: reversePatch(field.value, previous) }
    }
  };
}

export function decodeHistory(record) {
  const field = record.fields[fieldPath];
  if (!field || !Object.hasOwn(field, 'previousPatch')) return record;
  if (Object.hasOwn(field, 'previous') || !Array.isArray(field.value)) {
    throw new Error('Invalid bookmark history');
  }
  const { previousPatch, ...current } = field;
  const previous = restorePrevious(field.value, previousPatch);
  if (!Array.isArray(previous)) throw new Error('Invalid previous bookmark list');
  return { ...record, fields: { ...record.fields, [fieldPath]: { ...current, previous } } };
}

export async function compareHistory(writer, record, storage, version) {
  const [legacy, patch] = await Promise.all([
    encodeStorageItems(writer, record, storage, version),
    encodeStorageItems(writer, encodeHistory(record), storage, version)
  ]);
  const legacyBytes = storageBytes({ ...storage, ...legacy });
  const patchBytes = storageBytes({ ...storage, ...patch });
  return {
    legacy, patch, legacyBytes, patchBytes,
    selected: patchBytes < legacyBytes ? patch : legacy
  };
}
