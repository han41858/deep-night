function without(object, key) {
  if (!object || !Object.hasOwn(object, key)) return object;
  const copy = { ...object };
  delete copy[key];
  return copy;
}

function cleanBookmarks(groups) {
  if (!Array.isArray(groups)) return groups;
  return groups.map(group => Array.isArray(group?.items)
    ? { ...group, items: group.items.map(item => without(item, 'searchMatch')) }
    : group);
}

export function withoutSearchState(snapshot) {
  const state = without(snapshot.state, 'search');
  const search = state?.header?.search;
  return {
    ...snapshot,
    state: search ? { ...state, header: { ...state.header, search: without(search, 'string') } } : state,
    bookmark: cleanBookmarks(snapshot.bookmark)
  };
}

export function withoutSearchFields(record) {
  if (!record) return record;
  const fields = {};
  for (const [key, field] of Object.entries(record.fields)) {
    const path = JSON.parse(key);
    if (path.join('.') === 'state.header.search.string') continue;
    if (path.length === 1 && path[0] === 'bookmark') {
      fields[key] = { ...field };
      if (Object.hasOwn(field, 'value')) fields[key].value = cleanBookmarks(field.value);
      if (Object.hasOwn(field, 'previous')) fields[key].previous = cleanBookmarks(field.previous);
    } else if (path.join('.') === 'state.header.search' && Object.hasOwn(field, 'value')) {
      fields[key] = { ...field, value: without(field.value, 'string') };
    } else if (path.join('.') === 'state.header' && field.value?.search) {
      fields[key] = { ...field, value: { ...field.value, search: without(field.value.search, 'string') } };
    } else {
      fields[key] = field;
    }
  }
  return { ...record, fields };
}
