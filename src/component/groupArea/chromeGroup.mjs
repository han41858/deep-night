import { splitBookmarkId, validSplitPairs } from '../group/splitPairs.mjs';

export function canOpenChromeTabs(browser) {
  const tabs = browser?.tabs;
  return typeof tabs?.getCurrent === 'function'
    && typeof tabs.create === 'function'
    && typeof tabs.remove === 'function';
}

export function canOpenChromeGroup(browser) {
  return canOpenChromeTabs(browser)
    && typeof browser.tabs.group === 'function'
    && typeof browser.tabGroups?.update === 'function';
}

export function canOpenChromeSplit(browser) {
  return canOpenChromeTabs(browser) && typeof browser.tabs.createSplit === 'function';
}

export function canOpenChromeTabsInNewWindow(browser, { split = false } = {}) {
  return typeof browser?.windows?.create === 'function'
    && typeof browser.windows.remove === 'function'
    && typeof browser.tabs?.create === 'function'
    && (!split || typeof browser.tabs.createSplit === 'function');
}

function splitLaunchUnits(group) {
  const pairs = Object.entries(validSplitPairs(group));
  const itemsById = new Map(group.items.map(item => [splitBookmarkId(item), item]));
  const pairById = new Map();
  for (const [left, right] of pairs) {
    const unit = [itemsById.get(left).url, itemsById.get(right).url];
    pairById.set(left, unit);
    pairById.set(right, unit);
  }
  const units = [];
  const added = new Set();
  for (const item of group.items) {
    const pair = pairById.get(splitBookmarkId(item));
    if (!pair) {
      units.push([item.url]);
    } else if (!added.has(pair)) {
      units.push(pair);
      added.add(pair);
    }
  }
  return units;
}

export async function openChromeGroup(browser, items, title) {
  if (!items.length || !canOpenChromeGroup(browser)) return;

  return openChromeTabs(browser, items.map(item => [item.url]), { grouped: true, title });
}

export async function openChromeSplit(browser, group, { grouped = false } = {}) {
  if (!canOpenChromeSplit(browser) || (grouped && !canOpenChromeGroup(browser))) return;
  const units = splitLaunchUnits(group);
  if (!units.some(unit => unit.length === 2)) return;

  return openChromeTabs(browser, units, { grouped, title: group.name.text });
}

export async function openChromeTabs(browser, units, { grouped, title, newWindow = false, reuseCurrentTab = false, activateFirst = false }) {
  const { tabs, tabGroups, windows } = browser;
  let windowId;
  let reusedTabId;
  const tabIds = [];
  const splits = [];
  try {
    let firstTab;
    if (newWindow) {
      // Let the first saved URL seed the window so there is no extra blank tab.
      const created = await windows.create({ url: units[0][0] });
      windowId = created?.id;
      if (!Number.isInteger(windowId) || windowId < 0) {
        throw new Error('Cannot identify the new Chrome window.');
      }
      firstTab = created.tabs?.[0];
      if (!Number.isInteger(firstTab?.id) || firstTab.id < 0 || !Number.isInteger(firstTab.index)) {
        throw new Error('Cannot identify the first tab in the new Chrome window.');
      }
    } else {
      const source = await tabs.getCurrent();
      if (!source || !Number.isInteger(source.windowId) || source.windowId < 0) {
        throw new Error('Cannot identify the current Chrome window.');
      }
      windowId = source.windowId;
      if (reuseCurrentTab) {
        if (!Number.isInteger(source.id) || source.id < 0 || !Number.isInteger(source.index) || source.index < 0) {
          throw new Error('Cannot identify the current Chrome tab.');
        }
        firstTab = source;
        reusedTabId = source.id;
      }
    }

    let previous;
    for (const urls of units) {
      const unitIds = [];
      for (const url of urls) {
        const options = { url, windowId, active: false };
        if (previous) options.index = previous.index + 1;
        previous = firstTab ?? await tabs.create(options);
        firstTab = undefined;
        tabIds.push(previous.id);
        unitIds.push(previous.id);
      }
      if (unitIds.length === 2) splits.push(unitIds);
    }
    if (grouped) {
      const groupId = await tabs.group({ tabIds, createProperties: { windowId } });
      await tabGroups.update(groupId, { title });
    }
    // Chrome requires adjacent tabs with matching group membership when splitting.
    for (const pairIds of splits) await tabs.createSplit(pairIds);
    // Keep the current page intact until the rest of the layout is ready.
    if (reusedTabId !== undefined) await tabs.update(reusedTabId, { url: units[0][0] });
    else if (activateFirst && !newWindow) await tabs.update(tabIds[0], { active: true });
  } catch (error) {
    if (newWindow) {
      if (Number.isInteger(windowId) && windowId >= 0) {
        try {
          await windows.remove(windowId);
        } catch (cleanupError) {
          throw new AggregateError([error, cleanupError], 'Cannot restore the saved group or close its new window.');
        }
      }
    } else {
      const createdTabIds = tabIds.filter(id => id !== reusedTabId);
      await Promise.allSettled(createdTabIds.map(async id => tabs.remove(id)));
    }
    throw error;
  }
}
