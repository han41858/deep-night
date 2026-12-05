<picture>
  <source media="(prefers-color-scheme: dark)" srcset="asset/logo/deep-night.svg">
  <img src="asset/logo/deep-night-light.svg" alt="" width="96" height="96">
</picture>

# deepNight

Your night. On every device.

Based on nightTab 7.6.0.

A fork of **nightTab**, the customizable new tab page created by **zombieFox** and its contributors. deepNight adds optional Chrome account sync for bookmarks, groups, themes, and layout. [Original project](https://github.com/zombieFox/nightTab) · [Demo and screenshots](https://zombiefox.github.io/nightTab/) · [Support zombieFox](https://www.buymeacoffee.com/zombieFox/)

## Cloud Sync

1. Run `npm ci` and `npm run build`, then load `dist/web` as an unpacked extension in Chrome.
2. Use the same extension ID and Chrome account on each device. Enable Chrome's extension sync, then turn on **Settings → Data → Cloud Sync**.

Local images and file URLs stay on the device. On first connection, a customized device can use the existing cloud settings or upload its local changes. Resetting settings turns sync off on that device and preserves the cloud copy. Use the same app version on each device. **Data → Cloud Sync** keeps one backup from before the last incoming update and up to five recent recovery backups. Download any of these and open it with **Data → Restore**. The web app and Firefox use local storage. [Original nightTab help](https://github.com/zombieFox/nightTab/wiki)

## Development

Run `npm start` for the development server and `npm test` for the sync tests. The production build also creates `deepNight_YYYYMMdd_HHmmss.zip` in `dist/extension`, using the release timestamp (KST) in `src/manifest.json`. The Chrome update version is its numeric counterpart (`YYYY.MMDD.HHmm.ss`, without leading zeros). The release version is independent of the upstream data schema.

[Cloud Sync storage benchmark](docs/cloud-sync-storage.md) · [GPL-3.0 license](license) · [Privacy policy](PRIVACY.md)
