import { apply, diff, equal, hydrate, project, resolve } from './model.mjs';
import { pack, prefix, unpack } from './storage.mjs';

const metaKey = 'nightTab.cloudSync.v1';
const archivePrefix = metaKey + '.conflict.';
const debounce = 1500;
// Leave headroom below Chrome's sustained hourly limit, including after reload.
const writeInterval = 4500;
const retryInterval = 30000;

export function createCloudSync({
  local, area, changes, locks, read, write, defaults, busy, reload,
  setTimer = setTimeout, clearTimer = clearTimeout
}) {
  const base = project(defaults, defaults);
  let rendered = project(read(), defaults);
  let observed = meta().seen ?? {};
  let status = { code: 'off' };
  let timer;
  let inFlight = false;
  let rerun = false;
  let retryAfter = 0;
  const events = new EventTarget();

  function meta() {
    return JSON.parse(local.getItem(metaKey)) ?? {};
  }

  function persist(value) {
    local.setItem(metaKey, JSON.stringify(value));
  }

  function report(code, detail) {
    status = { code, detail };
    events.dispatchEvent(new Event('status'));
  }

  function schedule(delay = debounce) {
    clearTimer(timer);
    if (meta().enabled) timer = setTimer(run, Math.max(delay, retryAfter - Date.now()));
  }

  function capture(settings, before, seen) {
    const current = meta();
    const edits = diff(before, settings);
    if (!current.enabled || edits.length === 0) return;
    const record = current.record ?? { clock: 0, fields: {} };
    // Use a Lamport clock for deterministic ordering, with the observed
    // vector retained separately to detect genuinely concurrent edits.
    record.clock = Math.max(record.clock, ...Object.values(seen)) + 1;
    for (const [path, edit] of edits) record.fields[path] = { ...edit, clock: record.clock, seen };
    current.record = record;
    current.baseline = apply(current.baseline ?? before, edits);
    persist(current);
    report('pending');
    schedule();
  }

  function save(snapshot) {
    const settings = project(snapshot, defaults);
    const edits = diff(rendered, settings);
    const current = meta();
    if (!current.enabled) {
      rendered = settings;
      return snapshot;
    }
    // A second tab can have an older view. Apply only its actual edits to
    // the latest local copy, rather than restoring everything from that tab.
    const stored = read();
    const latest = project(stored, defaults);
    const result = equal(latest, rendered) ? snapshot : hydrate(snapshot, apply(latest, edits));
    try {
      capture(settings, rendered, observed);
    } catch (error) {
      report('error', error.message);
      schedule(retryInterval);
    }
    rendered = settings;
    return result;
  }

  function archive(snapshot, winners, conflicts) {
    for (const [path, alternative] of conflicts) {
      const key = archivePrefix + alternative.writer + '.' + alternative.clock + '.' + path;
      if (local.getItem(key) === null) {
        const variant = apply(base, [...winners, [path, alternative]]);
        local.setItem(key, JSON.stringify(hydrate(snapshot, variant)));
      }
    }
  }

  function conflictFiles() {
    const files = [];
    for (let index = 0; index < local.length; index++) {
      const key = local.key(index);
      if (key.startsWith(archivePrefix)) files.push(key);
    }
    return files.sort();
  }

  async function reconcile() {
    if (!meta().enabled) return;
    const storage = await area.get(null);
    const incoming = await unpack(storage);
    const current = meta();
    if (!current.enabled) return;

    const snapshot = read();
    const settings = project(snapshot, defaults);
    if (current.baseline && !equal(settings, current.baseline)) {
      // Recover local writes that survived a reload or a failed journal save.
      capture(settings, current.baseline, current.seen ?? {});
    }
    const journal = meta();
    const records = { ...(journal.remote ?? {}), ...incoming };
    for (const [writer, previous] of Object.entries(journal.remote ?? {})) {
      if (previous.clock > records[writer].clock) records[writer] = previous;
    }
    if (journal.record) records[journal.writer] = journal.record;
    const { winners, conflicts, seen } = resolve(records);
    const merged = apply(base, winners);
    const next = hydrate(snapshot, merged);
    const projected = project(next, defaults);
    const changed = !equal(settings, projected);
    const refreshView = !equal(rendered, settings);
    const canApply = !busy();

    archive(snapshot, winners, conflicts);
    if (!changed || canApply) {
      journal.baseline = projected;
      journal.seen = seen;
      journal.remote = { ...records };
      delete journal.remote[journal.writer];
      if (changed) write(next);
      if (!refreshView) observed = seen;
    }
    persist(journal);
    if ((changed || refreshView) && canApply) {
      reload();
      return;
    }

    let waitingToWrite = false;
    if (journal.record && journal.record.clock !== incoming[journal.writer]?.clock) {
      const wait = (journal.lastWrite ?? 0) + writeInterval - Date.now();
      if (wait > 0) {
        waitingToWrite = true;
        schedule(wait);
      } else {
        const items = await pack(journal.writer, journal.record, storage);
        const latest = meta();
        if (!latest.enabled || latest.writer !== journal.writer) return;
        latest.lastWrite = Date.now();
        persist(latest);
        await area.set(items);
      }
    }
    if (!meta().enabled) return;
    if (changed || refreshView) {
      report('waiting');
      schedule(debounce);
    } else {
      const latest = meta();
      if (waitingToWrite || latest.record?.clock !== journal.record?.clock) {
        report('pending');
        schedule();
      } else {
        report(conflictFiles().length ? 'conflict' : 'synced');
      }
    }
  }

  async function run() {
    if (!meta().enabled) return;
    if (inFlight) {
      rerun = true;
      return;
    }
    inFlight = true;
    try {
      await locks.request(metaKey, reconcile);
      retryAfter = 0;
    } catch (error) {
      if (meta().enabled) {
        report(error.code === 'quota' || /quota/i.test(error.message) ? 'quota' : 'error', error.message);
        retryAfter = Date.now() + retryInterval;
        schedule(retryInterval);
      }
    } finally {
      inFlight = false;
      // A change notification can arrive during a write or from another tab.
      if (rerun && meta().enabled && !retryAfter) schedule();
      rerun = false;
    }
  }

  function refresh() {
    if (!meta().enabled) {
      clearTimer(timer);
      report('off');
      return;
    }
    report('pending');
    schedule(0);
  }

  function enable(enabled) {
    const current = meta();
    if (current.enabled === enabled) return;
    current.enabled = enabled;
    current.writer ??= crypto.randomUUID();
    persist(current);
    if (enabled) {
      const settings = project(read(), defaults);
      capture(settings, current.baseline ?? base, current.seen ?? {});
      report('pending');
      schedule(0);
    } else {
      clearTimer(timer);
      report('off');
    }
  }

  changes.addListener((changed, areaName) => {
    if (areaName === 'sync' && Object.keys(changed).some(key => key.startsWith(prefix))) schedule();
  });

  if (meta().enabled) {
    report('pending');
    schedule(0);
  }

  return {
    save, enable, schedule, refresh, conflictFiles,
    conflict: key => local.getItem(key),
    status: () => ({ ...status, enabled: Boolean(meta().enabled) }),
    events
  };
}
