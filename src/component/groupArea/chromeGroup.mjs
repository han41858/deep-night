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

export async function openChromeTabs(browser, units, { grouped, title }) {
  const { tabs, tabGroups } = browser;
  const source = await tabs.getCurrent();
  if (!source || !Number.isInteger(source.windowId) || source.windowId < 0) {
    throw new Error('Cannot identify the current Chrome window.');
  }

  const { windowId } = source;
  const tabIds = [];
  const splits = [];
  try {
    let previous;
    for (const urls of units) {
      const unitIds = [];
      for (const url of urls) {
        const options = { url, windowId, active: false };
        if (previous) options.index = previous.index + 1;
        previous = await tabs.create(options);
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
  } catch (error) {
    await Promise.allSettled(tabIds.map(async id => tabs.remove(id)));
    throw error;
  }
}
