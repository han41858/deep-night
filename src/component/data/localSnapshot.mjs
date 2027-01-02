import { equal } from '../cloudSync/model.mjs';
import { mergeLists } from '../cloudSync/mergeLists.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function mergeLocalSnapshot(base, edited, latest) {
  if (equal(base, edited)) return latest;
  if (equal(base, latest) || equal(edited, latest)) return edited;
  if (Array.isArray(base) && Array.isArray(edited) && Array.isArray(latest)) {
    return mergeLists(base, edited, latest, equal) ?? latest;
  }
  if (!object(edited) || !object(latest) || (base !== undefined && !object(base))) return edited;
  const entries = [];
  for (const key of new Set([...Object.keys(base ?? {}), ...Object.keys(edited), ...Object.keys(latest)])) {
    const value = mergeLocalSnapshot(
      Object.hasOwn(base ?? {}, key) ? base[key] : undefined,
      Object.hasOwn(edited, key) ? edited[key] : undefined,
      Object.hasOwn(latest, key) ? latest[key] : undefined
    );
    if (value !== undefined) entries.push([key, value]);
  }
  return Object.fromEntries(entries);
}

export function localSnapshotWriter({ read, write, generation, advanceGeneration, locks, name, initial }) {
  let authored = initial;
  let revision = generation();
  async function transaction(action) {
    return typeof locks?.request === 'function' ? locks.request(name, action) : action();
  }

  return {
    save(snapshot, activeSave) {
      return transaction(() => {
        if (revision !== generation()) return false;
        const latest = read();
        const active = activeSave?.(snapshot);
        const merged = active ?? mergeLocalSnapshot(authored, snapshot, latest);
        if (!equal(merged, latest)) write(merged);
        authored = snapshot;
        return true;
      });
    },
    replace(action) {
      return transaction(() => {
        const result = action();
        revision = advanceGeneration();
        return result;
      });
    }
  };
}
