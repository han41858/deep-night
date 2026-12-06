import { apply, dateLocalizationKey, diff, equal, hydrate, isDateField, project, resolve } from './model.mjs';
import { pack, prefix, unpack } from './storage.mjs';

const metaKey = 'nightTab.cloudSync.v1';
const backupLimit = 5;
const archivePrefix = metaKey + '.conflict.';
const debounce = 1500;
// Leave headroom below Chrome's sustained hourly limit, including after reload.
const writeInterval = 4500;
const retryInterval = 30000;

export function createCloudSync({
  local, area, changes, locks, read, write, defaults, busy, reload,
  setTimer = setTimeout, clearTimer = clearTimeout
}) {
  const deviceDefaults = project(defaults, defaults);
  // Existing writer records contain deltas from a base without date localization.
  const base = apply(deviceDefaults, deviceDefaults.state.header.date?.localization
    ? [[dateLocalizationKey, { deleted: true }]]
    : []);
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

  function capture(settings, before, seen, current = meta()) {
    const edits = diff(before, settings);
    if (!current.enabled || current.joining || edits.length === 0) return false;
    const localization = settings.state.header.date?.localization;
    // Include the display mode when this device publishes a date edit; peers
    // otherwise interpret date edits from pre-Locale clients as Custom.
    const dateModeRecorded = current.record?.fields[dateLocalizationKey]
      || Object.values(current.remote ?? {}).some(record => record.fields[dateLocalizationKey]);
    if (localization && !dateModeRecorded && edits.some(([key]) => isDateField(key))
      && !edits.some(([key]) => key === dateLocalizationKey)) {
      edits.push([dateLocalizationKey, { value: localization }]);
    }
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
    return true;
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
      report(error.name === 'QuotaExceededError' ? 'localQuota' : 'error', error.message);
      schedule(retryInterval);
    }
    rendered = settings;
    return result;
  }

  function compactBackup(settings) {
    return JSON.stringify(hydrate(defaults, settings));
  }

  function conflictFiles() {
    const files = [];
    for (let index = 0; index < local.length; index++) {
      const key = local.key(index);
      if (key?.startsWith(archivePrefix)) files.push(key);
    }
    return files.sort();
  }

  function keepBackup(key, snapshot) {
    if (local.getItem(key) !== null) return;
    const files = conflictFiles().filter(file => file !== archivePrefix + 'previous');
    try {
      local.setItem(key, snapshot);
    } catch (error) {
      if (error.name !== 'QuotaExceededError') throw error;
      throw Object.assign(new Error('Device storage is full. Download and remove an older Cloud Sync backup.'), {
        code: 'localQuota'
      });
    }
    if (files.length >= backupLimit) local.removeItem(files[0]);
  }

  function archive(winners, conflicts) {
    if (!conflicts.length) return;
    const identity = conflicts.map(([path, field]) => [path, field.writer, field.clock]).sort();
    const signature = JSON.stringify(identity);
    const current = meta();
    if (current.conflictSignature === signature) return;
    const variants = new Map();
    for (const [path, field] of conflicts) {
      if (!variants.has(field.writer)) variants.set(field.writer, []);
      variants.get(field.writer).push([path, field]);
    }
    for (const [writer, fields] of variants) {
      const key = archivePrefix + Date.now() + '.' + writer + '.' + crypto.randomUUID();
      keepBackup(key, compactBackup(apply(base, [...winners, ...fields])));
    }
    current.conflictSignature = signature;
    persist(current);
  }

  function reset() {
    const current = meta();
    current.enabled = false;
    current.joining = false;
    current.joinChoice = undefined;
    current.pullAfterReset = true;
    persist(current);
    clearTimer(timer);
    report('off');
  }

  function chooseInitial(choice) {
    const current = meta();
    if (!current.enabled || !current.joining) return;
    if (choice !== 'cloud' && choice !== 'device') return;
    current.joinChoice = choice;
    persist(current);
    refresh();
  }

  async function reconcile() {
    if (!meta().enabled) return;
    const storage = await area.get(null);
    const unavailable = new Map();
    const incoming = await unpack(storage, {
      version: defaults.version,
      onError: (writer, error) => unavailable.set(writer, error.message)
    });
    const current = meta();
    if (!current.enabled) return;

    const snapshot = read();
    const settings = project(snapshot, defaults);
    if (current.joining) {
      const cloud = resolve(incoming);
      const hasLocalEdits = !equal(settings, deviceDefaults) && !equal(settings, base);
      if (hasLocalEdits && unavailable.size && !cloud.winners.length) {
        report('degraded', [...new Set(unavailable.values())].join('. '));
        schedule(retryInterval);
        return;
      }
      if (hasLocalEdits && cloud.winners.length && !current.joinChoice) {
        report('choose');
        return;
      }
      if (hasLocalEdits && current.joinChoice === 'cloud') {
        keepBackup(archivePrefix + Date.now() + '.initial', compactBackup(settings));
      }
      const upload = current.joinChoice === 'device' || !cloud.winners.length;
      current.joining = false;
      current.baseline = settings;
      current.joinChoice = undefined;
      if (!upload || !hasLocalEdits || !capture(settings, base, cloud.seen, current)) persist(current);
    }
    if (current.pullAfterReset) {
      current.pullAfterReset = false;
      current.baseline = settings;
      persist(current);
    }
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
    const localization = settings.state.header.date?.localization;
    if (localization && !winners.some(([key]) => isDateField(key))) {
      merged.state.header.date.localization = localization;
    }
    const next = hydrate(snapshot, merged);
    const projected = project(next, defaults);
    const changed = !equal(settings, projected);
    const refreshView = !equal(rendered, settings);
    const canApply = !busy();

    archive(winners, conflicts);
    journal.conflictSignature = meta().conflictSignature;
    if (changed && canApply) {
      const key = archivePrefix + 'previous';
      local.setItem(key, compactBackup(settings));
    }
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
        const items = await pack(journal.writer, journal.record, storage, defaults.version);
        const latest = meta();
        if (!latest.enabled || latest.writer !== journal.writer) return;
        latest.lastWrite = Date.now();
        persist(latest);
        try {
          await area.set(items);
        } catch (error) {
          if (/quota|write operations/i.test(error.message)) {
            throw Object.assign(new Error(error.message), { code: 'quota' });
          }
          throw error;
        }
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
        if (unavailable.size) {
          report('degraded', [...new Set(unavailable.values())].join('. '));
          schedule(retryInterval);
        } else {
          report(conflicts.length ? 'conflict' : 'synced');
        }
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
        const code = error.code === 'quota' ? 'quota'
          : error.code === 'localQuota' || error.name === 'QuotaExceededError' ? 'localQuota' : 'error';
        report(code, error.message);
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
    if (enabled && !current.writer && !current.pullAfterReset) current.joining = true;
    current.writer ??= crypto.randomUUID();
    persist(current);
    if (enabled) {
      const settings = project(read(), defaults);
      if (!current.pullAfterReset) {
        capture(settings, current.baseline ?? base, current.seen ?? {});
      }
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
    save, enable, schedule, refresh, reset, chooseInitial, conflictFiles,
    removeBackup: key => {
      if (!conflictFiles().includes(key)) return;
      local.removeItem(key);
      report(status.code, status.detail);
      schedule(0);
    },
    conflict: key => local.getItem(key),
    status: () => ({ ...status, enabled: Boolean(meta().enabled) }),
    events
  };
}
