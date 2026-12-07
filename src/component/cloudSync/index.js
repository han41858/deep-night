import { APP_NAME } from '../../constant';
import { browserDetect } from '../browserDetect';
import { createCloudSync } from './controller.mjs';

export let cloudSync;

export function initCloudSync(options) {
  const chrome = globalThis.chrome;
  const supported = browserDetect().chrome
    && chrome?.runtime?.id
    && chrome.storage?.sync
    && navigator.locks
    && globalThis.CompressionStream
    && globalThis.DecompressionStream;
  if (!supported) return;
  cloudSync = createCloudSync({
    ...options,
    local: window.localStorage,
    area: chrome.storage.sync,
    changes: chrome.storage.onChanged,
    locks: navigator.locks,
    online: () => navigator.onLine
  });
  window.addEventListener('storage', event => {
    if (event.key === APP_NAME) cloudSync.schedule();
    if (event.key === 'nightTab.cloudSync.v1') {
      const previous = JSON.parse(event.oldValue);
      const current = JSON.parse(event.newValue);
      if (previous?.enabled !== current?.enabled) cloudSync.refresh();
    }
  });
  window.addEventListener('online', () => cloudSync.schedule(0));
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) cloudSync.schedule(0);
  });
}
