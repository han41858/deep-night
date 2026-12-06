export function canOpenChromeGroup(browser) {
  return typeof browser?.tabs?.getCurrent === 'function'
    && typeof browser.tabs.create === 'function'
    && typeof browser.tabs.group === 'function'
    && typeof browser.tabs.remove === 'function'
    && typeof browser?.tabGroups?.update === 'function';
}

export async function openChromeGroup(browser, items, title) {
  if (!items.length || !canOpenChromeGroup(browser)) return;

  const urls = items.map(item => item.url);
  const { tabs, tabGroups } = browser;
  const source = await tabs.getCurrent();
  if (!source || !Number.isInteger(source.windowId) || source.windowId < 0) {
    throw new Error('Cannot identify the current Chrome window.');
  }

  const { windowId } = source;
  const tabIds = [];
  try {
    let previous;
    for (const url of urls) {
      const options = { url, windowId, active: false };
      if (previous) options.index = previous.index + 1;
      previous = await tabs.create(options);
      tabIds.push(previous.id);
    }
    const groupId = await tabs.group({ tabIds, createProperties: { windowId } });
    await tabGroups.update(groupId, { title });
  } catch (error) {
    await Promise.allSettled(tabIds.map(async id => tabs.remove(id)));
    throw error;
  }
}
