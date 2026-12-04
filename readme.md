# nightTab-sync

A fork of **nightTab**, the customizable new tab page created by **zombieFox** and its contributors. This fork adds optional Chrome account sync for bookmarks, groups, themes, and layout. [Original project](https://github.com/zombieFox/nightTab) · [Demo and screenshots](https://zombiefox.github.io/nightTab/) · [Support zombieFox](https://www.buymeacoffee.com/zombieFox/)

## Cloud Sync

1. Run `npm ci` and `npm run build`, then load `dist/web` as an unpacked extension in Chrome.
2. Use the same extension ID and Chrome account on each device. Enable Chrome's extension sync, then turn on **Settings → Data → Cloud Sync**.

Local images and offline edits stay available on the device. If changes conflict, you can download a recovery backup from **Data → Cloud Sync** and open it with **Data → Restore**. The web app and Firefox use local storage. [Original nightTab help](https://github.com/zombieFox/nightTab/wiki)

## Development

Run `npm start` for the development server and `node --test test/cloudSync.test.mjs` for the sync tests. The production build also creates an extension ZIP in `dist/extension`.

[GPL-3.0 license](license)
