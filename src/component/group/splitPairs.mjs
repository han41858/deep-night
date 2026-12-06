export function splitBookmarkId(item) {
  const timestamp = item?.timestamp;
  if (Number.isSafeInteger(timestamp) && timestamp >= 0) return String(timestamp);
  if (typeof timestamp === 'string' && /^\d+$/.test(timestamp)) return timestamp;
  return undefined;
}

function uniqueBookmarkIds(group) {
  const ids = group.items.map(splitBookmarkId);
  const seen = new Set();
  const duplicates = new Set();
  for (const id of ids) {
    if (seen.has(id)) duplicates.add(id);
    seen.add(id);
  }
  return ids.filter(id => id !== undefined && !duplicates.has(id));
}

export function splitCandidates(group, item) {
  const id = splitBookmarkId(item);
  const ids = uniqueBookmarkIds(group);
  if (!ids.includes(id)) return [];
  return group.items.filter(candidate => {
    const candidateId = splitBookmarkId(candidate);
    return candidateId !== id && ids.includes(candidateId);
  });
}

export function validSplitPairs(group) {
  const available = new Set(uniqueBookmarkIds(group));
  const pairs = {};
  for (const [left, right] of Object.entries(group.splitPairs ?? {})) {
    if (left === right || !available.has(left) || !available.has(right)) continue;
    pairs[left] = right;
    available.delete(left);
    available.delete(right);
  }
  return pairs;
}

export function splitPartner(group, item) {
  const id = splitBookmarkId(item);
  const pairs = validSplitPairs(group);
  return pairs[id] ?? Object.keys(pairs).find(left => pairs[left] === id);
}

export function pruneSplitPairs(group) {
  if (!Object.hasOwn(group, 'splitPairs')) return;
  const pairs = validSplitPairs(group);
  if (Object.keys(pairs).length) group.splitPairs = pairs;
  else delete group.splitPairs;
}

export function setSplitPartner(group, item, partner) {
  const id = splitBookmarkId(item);
  const ids = uniqueBookmarkIds(group);
  if (!ids.includes(id) || (partner !== null && (partner === id || !ids.includes(partner)))) return;

  const pairs = validSplitPairs(group);
  for (const [left, right] of Object.entries(pairs)) {
    if ([id, partner].includes(left) || [id, partner].includes(right)) delete pairs[left];
  }
  if (partner !== null) {
    const [left, right] = ids.indexOf(id) < ids.indexOf(partner) ? [id, partner] : [partner, id];
    pairs[left] = right;
  }
  if (Object.keys(pairs).length) group.splitPairs = pairs;
  else delete group.splitPairs;
}
