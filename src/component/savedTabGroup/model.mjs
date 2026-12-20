import {
  canOpenChromeGroup,
  canOpenChromeSplit,
  canOpenChromeTabs,
  canOpenChromeTabsInNewWindow,
  openChromeTabs
} from '../groupArea/chromeGroup.mjs';

const isWebUrl = value => {
  if (typeof value !== 'string') return false;
  try {
    return ['https:', 'http:'].includes(new URL(value).protocol);
  } catch {
    return false;
  }
};

export function composeTabGroup(title, units) {
  const urls = units.map(unit => unit.map(url => url.trim()));
  if (!urls.length || urls.some(unit => ![1, 2].includes(unit.length) || !unit.every(isWebUrl))) {
    return null;
  }
  return { title: title.trim(), units: urls.map(unit => unit.map(url => ({ url }))) };
}

export function composeTabGroupPreview(title, units) {
  const previewUnits = units.map(unit => unit
    .map(url => url.trim())
    .filter(isWebUrl)
    .map(url => ({ url })))
    .filter(unit => unit.length > 0);
  return { title: title.trim(), units: previewUnits };
}

export function canSaveTabGroup(browser) {
  return canOpenChromeGroup(browser)
    && canOpenChromeSplit(browser)
    && typeof browser.tabs.query === 'function'
    && typeof browser.tabGroups.query === 'function'
    && typeof browser.permissions?.request === 'function'
    && typeof browser.permissions.remove === 'function';
}

export function snapshotTabGroup(title, tabs) {
  const ordered = tabs.map(tab => ({ index: tab.index, splitViewId: tab.splitViewId, url: tab.url || tab.pendingUrl }))
    .sort((left, right) => left.index - right.index);
  if (!ordered.length || ordered.some(tab => !isWebUrl(tab.url))) {
    throw new Error('Group contains a tab with no available web address.');
  }
  if (ordered.some((tab, index) => !Number.isInteger(tab.splitViewId) || tab.splitViewId < -1
    || !Number.isInteger(tab.index) || tab.index < 0
    || (index > 0 && ordered[index - 1].index + 1 !== tab.index))) {
    throw new Error('Group tab order or split layout is unavailable.');
  }

  const units = [];
  const seenSplits = new Set();
  for (let index = 0; index < ordered.length; index++) {
    const tab = ordered[index];
    const unit = [{ url: tab.url }];
    if (tab.splitViewId >= 0) {
      const next = ordered[index + 1];
      if (seenSplits.has(tab.splitViewId)
        || next?.splitViewId !== tab.splitViewId
        || next.index !== tab.index + 1) {
        throw new Error('Group contains an incomplete split pair.');
      }
      seenSplits.add(tab.splitViewId);
      unit.push({ url: next.url });
      index++;
    }
    units.push(unit);
  }

  return { title, units };
}

export async function captureTabGroup(browser, group) {
  const permission = { permissions: ['tabs'] };
  if (!await browser.permissions.request(permission)) return null;

  try {
    const { id: groupId, windowId, title } = group;
    const tabs = await browser.tabs.query({ windowId, groupId });
    return snapshotTabGroup(title ?? '', tabs);
  } finally {
    await browser.permissions.remove(permission);
  }
}

function isValidSnapshot(snapshot) {
  const units = snapshot?.units;
  return typeof snapshot?.title === 'string' && Array.isArray(units) && units.length > 0
    && units.every(unit => Array.isArray(unit) && [1, 2].includes(unit.length)
      && unit.every(tab => isWebUrl(tab?.url)));
}

function supportsRestore(browser, units, { newWindow, reuseCurrentTab, activateFirst }) {
  const split = units.some(unit => unit.length === 2);
  if (newWindow) return canOpenChromeTabsInNewWindow(browser, { split });
  if ((reuseCurrentTab || activateFirst) && typeof browser?.tabs?.update !== 'function') return false;
  return split ? canOpenChromeSplit(browser) : canOpenChromeTabs(browser);
}

export function canOpenSavedTabGroup(browser, snapshot, options = {}) {
  return isValidSnapshot(snapshot) && supportsRestore(browser, snapshot.units, options);
}

export async function openSavedTabGroup(browser, snapshot, { newWindow = false, reuseCurrentTab = false, activateFirst = false } = {}) {
  if (!isValidSnapshot(snapshot)) {
    throw new Error('Saved group is invalid.');
  }
  const { units } = snapshot;
  if (!supportsRestore(browser, units, { newWindow, reuseCurrentTab, activateFirst })) {
    throw new Error('Cannot restore saved group in this browser.');
  }

  // Chrome keeps every tab group it has seen, so reopening as a group would pile up saved copies.
  await openChromeTabs(browser, units.map(unit => unit.map(tab => tab.url)), {
    grouped: false,
    newWindow,
    reuseCurrentTab,
    activateFirst
  });
}
