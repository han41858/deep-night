<picture>
  <source media="(prefers-color-scheme: dark)" srcset="asset/logo/deep-night.svg">
  <img src="asset/logo/deep-night-light.svg" alt="deepNight logo" width="96" height="96">
</picture>

# deepNight

A customizable new tab with optional Chrome sync for bookmarks, groups, themes, and layout. Built on nightTab 7.6.0 by **zombieFox and contributors**. [Original project](https://github.com/zombieFox/nightTab) · [Demo](https://zombiefox.github.io/nightTab/) · [Support zombieFox](https://www.buymeacoffee.com/zombieFox/)

## Install and sync

1. Run `npm ci` and `npm run build`. In Chrome, open `chrome://extensions` and load `dist/web` as an unpacked extension.
2. On each device, use the same extension ID, app version, and Chrome account. Enable Chrome extension sync, then turn on **Settings → Data → Cloud Sync**.

Cloud Sync is off by default. Local images and file links stay on the device. Export or restore a JSON backup from **Settings → Data**.

## Development

Run `npm start` to develop locally or `npm test` to check Cloud Sync. The production build also creates a ZIP in `dist/extension/`.

[Sync storage benchmark](docs/cloud-sync-storage.md) · [Privacy policy](PRIVACY.md) · [GPL-3.0 license](license)
