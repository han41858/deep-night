// Return null for gestures Chrome should handle, including macOS Control-click.
export function savedGroupClickOptions(event, isMac) {
  if (event.defaultPrevented || event.altKey || (isMac && event.ctrlKey)) return null;
  if (event.type === 'auxclick' && event.button === 1) return { reuseCurrentTab: false };
  if (event.type !== 'click' || event.button !== 0) return null;
  if (isMac ? event.metaKey : event.ctrlKey) {
    return { reuseCurrentTab: false, activateFirst: Boolean(event.shiftKey) };
  }
  if (event.ctrlKey || event.metaKey) return null;
  if (event.shiftKey) return { newWindow: true };
  return {};
}
