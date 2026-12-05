<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="asset/logo/deep-night.svg">
    <img src="asset/logo/deep-night-light.svg" alt="deepNight logo" width="112" height="112">
  </picture>
</p>

<h1 align="center">deepNight</h1>

<p align="center"><em>A new tab after dark.</em></p>

Built on [nightTab 7.6.0](https://github.com/zombieFox/nightTab) by **zombieFox and contributors**. [Original demo](https://zombiefox.github.io/nightTab/) · [Support zombieFox](https://www.buymeacoffee.com/zombieFox/)

## What's new in deepNight

- **Chrome Cloud Sync** — Sync bookmarks, groups, themes, and layout across devices.
- **First sync choice** — Bring in your cloud settings or upload changes from this device.
- **Sync recovery** — Download a JSON backup of previous settings or conflicting edits from **Data → Cloud Sync**.

## Get started

1. Run `npm ci` and `npm run build`, then load `dist/web` at `chrome://extensions` as an unpacked extension.
2. Use the same extension ID, app version, and Chrome account on each device. Enable Chrome extension sync, then turn on **Settings → Data → Cloud Sync**.

Cloud Sync is off by default. Local images and file links stay on the device.

## Development

Use `npm start` to run locally and `npm test` to test Cloud Sync. Builds create a ZIP in `dist/extension/`.

[Sync storage benchmark](docs/cloud-sync-storage.md) · [Privacy policy](PRIVACY.md) · [GPL-3.0 license](license)
