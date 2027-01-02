import { withoutSearchState } from '../data/searchState.mjs';
import { mergeLists } from './mergeLists.mjs';
import { hasOverlappingSplitPairs, pruneSplitPairs } from '../group/splitPairs.mjs';

const setupKeys = ['language', 'layout', 'header', 'bookmark', 'group', 'toolbar', 'theme'];
const temporary = new Set([
  'state.header.edit', 'state.bookmark.edit', 'state.bookmark.add',
  'state.group.edit', 'state.group.add', 'state.theme.custom.edit', 'state.layout.breakpoint'
]);

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const localMedia = (value, path) => ['url', 'favicon'].includes(path.at(-1))
  && typeof value === 'string' && /^(data|blob|file|filesystem):/i.test(value.trim());

export function equal(left, right) {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((value, index) => equal(value, right[index]));
  }
  return object(left) && object(right) && Object.keys(left).length === Object.keys(right).length
    && Object.keys(left).every(key => Object.hasOwn(right, key) && equal(left[key], right[key]));
}

function projectValue(value, path) {
  if (Array.isArray(value)) return value.map(item => projectValue(item, [...path, '*']));
  if (!object(value)) return localMedia(value, path) ? '' : value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !temporary.has([...path, key].join('.'))
      && !(path.join('.') === 'bookmark.*' && key === 'collapse'))
    .map(([key, child]) => [key, projectValue(child, [...path, key])]));
}

export function project(snapshot, defaults) {
  const setup = Object.fromEntries(setupKeys.map(key => [key, snapshot.state[key] ?? defaults.state[key]]));
  const projected = projectValue(withoutSearchState({ state: setup, bookmark: snapshot.bookmark }), []);
  // The default header order is populated during rendering. The bookmark
  // CSS lookup also adds an empty item object in older upstream snapshots.
  projected.bookmark.forEach(pruneSplitPairs);
  const header = projected.state.header;
  const defaultDate = defaults.state.header.date;
  if (defaultDate) {
    header.date ??= projectValue(defaultDate, ['state', 'header', 'date']);
    if (defaultDate.localization) header.date.localization ??= { ...defaultDate.localization };
  }
  if (equal(header.order, ['clock', 'date', 'search', 'toolbar'])) header.order = [];
  if (equal(projected.state.bookmark.item, {})) delete projected.state.bookmark.item;
  const accent = projected.state.theme?.accent;
  if (accent?.random?.active || accent?.cycle?.active) {
    accent.hsl = { ...defaults.state.theme.accent.hsl };
    accent.rgb = { ...defaults.state.theme.accent.rgb };
  }
  return projected;
}

function corresponding(items, item, index) {
  if (!object(item)) return undefined;
  if (item.timestamp != null) return items.find(candidate => candidate?.timestamp === item.timestamp);
  if (item.items) {
    const timestamps = new Set(item.items.map(link => link.timestamp).filter(value => value != null));
    return items.find(candidate => candidate?.items?.some(link => timestamps.has(link.timestamp)))
      ?? items.find(candidate => candidate?.name?.text === item.name?.text);
  }
  if (typeof item.name === 'string') return items.find(candidate => candidate?.name === item.name);
  return items[index];
}

function overlayDeviceFields(value, local, path) {
  if (localMedia(local, path)) return local;
  if (Array.isArray(value)) {
    const items = Array.isArray(local) ? local : [];
    return value.map((item, index) => overlayDeviceFields(item, corresponding(items, item, index), [...path, '*']));
  }
  if (!object(value)) return value;
  const result = Object.fromEntries(Object.entries(value).map(([key, child]) => [
    key, overlayDeviceFields(child, local?.[key], [...path, key])
  ]));
  for (const [key, child] of Object.entries(local ?? {})) {
    if (temporary.has([...path, key].join('.')) || (path.join('.') === 'bookmark.*' && key === 'collapse')) {
      result[key] = child;
    }
  }
  if (path.join('.') === 'bookmark.*') result.collapse ??= false;
  return result;
}

export function hydrate(snapshot, settings) {
  const state = overlayDeviceFields(settings.state, snapshot.state, ['state']);
  const accent = state.theme?.accent;
  if (accent?.random?.active || accent?.cycle?.active) {
    accent.hsl = snapshot.state.theme?.accent?.hsl ?? accent.hsl;
    accent.rgb = snapshot.state.theme?.accent?.rgb ?? accent.rgb;
  }
  const bookmark = overlayDeviceFields(settings.bookmark, snapshot.bookmark, ['bookmark']);
  bookmark.forEach(pruneSplitPairs);
  return {
    ...snapshot,
    state: { ...snapshot.state, ...state },
    bookmark
  };
}

const dateLocalizationKey = JSON.stringify(['state', 'header', 'date', 'localization']);

export function diff(before, after, path = [], changes = []) {
  if (equal(before, after)) return changes;
  if (object(before) && object(after) && JSON.stringify(path) !== dateLocalizationKey) {
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      diff(before[key], after[key], [...path, key], changes);
    }
  } else {
    const change = after === undefined ? { deleted: true } : { value: after };
    if (Array.isArray(before) && Array.isArray(after)
      && ['bookmark', 'state.theme.custom.all'].includes(path.join('.'))) change.previous = before;
    changes.push([JSON.stringify(path), change]);
  }
  return changes;
}

export function apply(base, changes) {
  const result = structuredClone(base);
  for (const [key, change] of changes) {
    const path = JSON.parse(key);
    const leaf = path.pop();
    let parent = result;
    for (const part of path) {
      if (!object(parent[part])) parent[part] = {};
      parent = parent[part];
    }
    if (change.deleted) delete parent[leaf];
    else parent[leaf] = structuredClone(change.value);
  }
  return result;
}

export function validRecord(record) {
  if (!object(record) || !Number.isSafeInteger(record.clock) || record.clock < 1 || !object(record.fields)) return false;
  return Object.entries(record.fields).every(([key, field]) => {
    const path = JSON.parse(key);
    return Array.isArray(path) && path.length > 0 && path.length <= 20
      && (path[0] === 'bookmark' ? path.length === 1 : path[0] === 'state' && setupKeys.includes(path[1]))
      && path.every(part => typeof part === 'string' && !['__proto__', 'prototype', 'constructor'].includes(part))
      && object(field) && Number.isSafeInteger(field.clock) && field.clock > 0 && field.clock <= record.clock
      && object(field.seen) && Object.values(field.seen).every(clock => Number.isSafeInteger(clock) && clock >= 0)
      && (field.deleted === true || Object.hasOwn(field, 'value'));
  });
}

// A writer only replaces its own record in Chrome. Causal observations remove
// superseded values; concurrent values stay available for recovery.
export function resolve(records) {
  const candidates = new Map();
  const seen = {};
  for (const [writer, record] of Object.entries(records)) {
    seen[writer] = record.clock;
    for (const [path, field] of Object.entries(record.fields)) {
      if (!candidates.has(path)) candidates.set(path, []);
      candidates.get(path).push({ ...field, writer });
    }
  }
  const winners = [];
  const conflicts = [];
  for (const [path, versions] of candidates) {
    const live = versions.filter(field => !versions.some(other =>
      other !== field && (other.seen[field.writer] ?? 0) >= field.clock));
    live.sort((left, right) => right.clock - left.clock || (left.writer < right.writer ? 1 : -1));
    const [winner, ...alternatives] = live;
    if (!winner) throw new Error('Invalid Cloud Sync history');
    let selected = winner;
    if (Array.isArray(winner.previous) && alternatives.length
      && alternatives.every(field => equal(field.previous, winner.previous))) {
      let merged = winner.value;
      for (const alternative of alternatives) {
        merged = mergeLists(winner.previous, merged, alternative.value, equal);
        if (merged === undefined) break;
      }
      // Keep the existing winner and recovery copies if a three-way merge
      // would pair one bookmark with multiple peers.
      const overlappingPairs = path === '["bookmark"]' && Array.isArray(merged) && merged.some(hasOverlappingSplitPairs);
      if (merged !== undefined && !overlappingPairs) {
        selected = { ...winner, value: merged };
      }
    }
    winners.push([path, selected]);
    if (selected !== winner) continue;
    for (const alternative of alternatives) {
      if (winner.deleted !== alternative.deleted || !equal(winner.value, alternative.value)) {
        conflicts.push([path, alternative]);
      }
    }
  }
  return { winners, conflicts, seen };
}
