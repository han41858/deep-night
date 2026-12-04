// Group names, bookmark timestamps and saved theme names are the identifiers
// available in upstream backups. Ambiguous identities require recovery copies.
function identity(value) {
  if (Array.isArray(value?.items)) return value.name?.text;
  if (value?.timestamp != null) return String(value.timestamp);
  if (typeof value?.name === 'string') return value.name;
}

const record = value => value != null && typeof value === 'object' && !Array.isArray(value);
const conflict = Symbol('conflict');

export function mergeLists(base, left, right, equal) {
  function merge(before, first, second) {
    if (equal(first, second) || equal(before, second)) return first;
    if (equal(before, first)) return second;
    if (record(before) && record(first) && record(second)) {
      const entries = [];
      for (const key of new Set([...Object.keys(before), ...Object.keys(first), ...Object.keys(second)])) {
        const value = merge(before[key], first[key], second[key]);
        if (value === conflict) return conflict;
        if (value !== undefined) entries.push([key, value]);
      }
      return Object.fromEntries(entries);
    }
    if (Array.isArray(before) && Array.isArray(first) && Array.isArray(second)) {
      return mergeArray(before, first, second);
    }
    return conflict;
  }

  function mergeArray(before, first, second) {
    const lists = [before, first, second].map(list => list.map(identity));
    if (lists.some(ids => ids.includes(undefined) || new Set(ids).size !== ids.length)) return conflict;
    const [baseIds, leftIds, rightIds] = lists;
    const maps = [before, first, second].map((list, index) =>
      new Map(list.map((item, position) => [lists[index][position], item])));
    const merged = new Map();
    for (const id of new Set([...baseIds, ...leftIds, ...rightIds])) {
      const value = merge(...maps.map(map => map.get(id)));
      if (value === conflict) return conflict;
      if (value !== undefined) merged.set(id, value);
    }

    const common = new Set(leftIds.filter(id => rightIds.includes(id) && merged.has(id)));
    const existing = list => list.filter(id => common.has(id) && baseIds.includes(id));
    const leftOrder = existing(leftIds);
    const rightOrder = existing(rightIds);
    const baseOrder = existing(baseIds);
    if (!equal(leftOrder, rightOrder) && !equal(leftOrder, baseOrder) && !equal(rightOrder, baseOrder)) {
      return conflict;
    }
    const [primary, secondary] = equal(leftOrder, baseOrder) ? [rightIds, leftIds] : [leftIds, rightIds];
    const order = primary.filter(id => merged.has(id));
    for (const [index, id] of secondary.entries()) {
      if (!merged.has(id) || order.includes(id)) continue;
      const next = secondary.slice(index + 1).find(candidate => order.includes(candidate));
      if (next === undefined) order.push(id);
      else order.splice(order.indexOf(next), 0, id);
    }
    return order.map(id => merged.get(id));
  }

  const merged = merge(base, left, right);
  return merged === conflict ? undefined : merged;
}
