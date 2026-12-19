import { state } from '../state';
import { cloudSync } from '../cloudSync';

import { ToolbarControl } from '../toolbarControl';

const toolbar = {};

toolbar.current = null;

const updateSync = () => {
  toolbar.current?.update.sync(Boolean(cloudSync?.status().active));
};

toolbar.bar = {};

toolbar.bar.render = () => {

  toolbar.current = new ToolbarControl();
  updateSync();

  const body = document.querySelector('body');

  switch (state.get.current().toolbar.location) {

    case 'corner':

      body.appendChild(toolbar.current.toolbar());

      break;

  }

};

toolbar.init = () => {
  toolbar.bar.render();
  toolbar.current.update.edit();
  if (cloudSync) {
    cloudSync.events.addEventListener('status', updateSync);
    document.addEventListener('visibilitychange', updateSync);
    window.addEventListener('online', updateSync);
    window.addEventListener('offline', updateSync);
  }
};

export { toolbar };
