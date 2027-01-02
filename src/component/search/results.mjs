export function collectSearchResults(groups, match) {
  let total = 0;
  let changed = false;
  const group = groups.map(({ items }) => {
    let searchMatch = 0;
    for (const item of items) {
      if (match) {
        const next = match(item);
        if (Boolean(item.searchMatch) !== next) changed = true;
        item.searchMatch = next;
      }
      if (item.searchMatch) searchMatch++;
    }
    total += searchMatch;
    return { bookmarkCount: items.length, searchMatch };
  });
  return { total, group, changed };
}

export function destroySortables(instances) {
  for (const instance of instances.splice(0)) instance.destroy();
}
