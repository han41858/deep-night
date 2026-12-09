const activeMenus = new WeakMap();
const headerControl = 'button, a, [role="button"], [role="link"], [draggable="true"], .group-control-sort';

export const openContextMenu = ({ document, x, y, items }) => {
  activeMenus.get(document)?.();

  const previousFocus = document.activeElement;
  const menu = document.createElement('div');
  menu.className = 'context-menu-popup';
  menu.setAttribute('role', 'menu');

  const positionMenu = () => {
    const { clientWidth, clientHeight } = document.documentElement;
    menu.style.maxWidth = `${clientWidth}px`;
    menu.style.maxHeight = `${clientHeight}px`;
    menu.style.left = `${Math.max(0, Math.min(x, clientWidth - menu.offsetWidth))}px`;
    menu.style.top = `${Math.max(0, Math.min(y, clientHeight - menu.offsetHeight))}px`;
  };

  const close = (restoreFocus = false) => {
    if (activeMenus.get(document) !== close) {
      return false;
    }

    activeMenus.delete(document);
    document.removeEventListener('click', dismissOutside, true);
    document.removeEventListener('contextmenu', dismissOutside, true);
    document.removeEventListener('keydown', handleKey, true);
    document.defaultView.removeEventListener('resize', positionMenu);
    menu.remove();

    if (restoreFocus && previousFocus?.isConnected) {
      previousFocus.focus({ preventScroll: true });
    }

    return true;
  };

  const dismissOutside = event => {
    if (!menu.contains(event.target)) {
      close();
    }
  };

  const handleKey = event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === 'Tab') {
      close(true);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const index = buttons.indexOf(document.activeElement);
      const next = event.key === 'ArrowDown' ? index + 1 : index - 1;
      event.preventDefault();
      buttons[(next + buttons.length) % buttons.length].focus({ preventScroll: true });
    }
  };

  const buttons = items.map(({ label, action }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.tabIndex = -1;
    button.className = 'context-menu-popup-item';
    button.setAttribute('role', 'menuitem');
    button.textContent = label;
    button.addEventListener('click', () => {
      if (close(true)) {
        action();
      }
    });
    menu.appendChild(button);
    return button;
  });

  document.body.appendChild(menu);
  positionMenu();
  activeMenus.set(document, close);
  document.addEventListener('click', dismissOutside, true);
  document.addEventListener('contextmenu', dismissOutside, true);
  document.addEventListener('keydown', handleKey, true);
  document.defaultView.addEventListener('resize', positionMenu);
  buttons[0].focus({ preventScroll: true });
};

const bookmarkControl = 'button, [role="button"], [draggable="true"], .bookmark-drag-handle';

export const bindBookmarkContextMenu = (tile, { preview, getLink, opensInNewTab, labels, edit, savedTabGroupActions }) => {
  const getUrl = () => {
    const link = getLink();
    if (preview || link?.savedTabGroup || typeof link?.url !== 'string') {
      return null;
    }

    const url = link.url.trim();
    try {
      return new URL(url).protocol === 'javascript:' ? null : url;
    } catch {
      return null;
    }
  };

  const withCurrentUrl = action => () => {
    const url = getUrl();
    if (url) {
      action(url);
    }
  };

  tile.addEventListener('contextmenu', event => {
    if (event.defaultPrevented) {
      return;
    }

    const control = event.target.closest?.(bookmarkControl);
    if (preview || (control && tile.contains(control))) {
      return;
    }

    const snapshot = getLink()?.savedTabGroup;
    const savedItems = [];
    if (snapshot) {
      if (!savedTabGroupActions) return;

      const withSavedGroup = action => () => {
        if (getLink()?.savedTabGroup) action();
      };
      if (savedTabGroupActions.canOpen(snapshot)) {
        savedItems.push({ label: labels.open, action: withSavedGroup(() => savedTabGroupActions.open()) });
      }
      const newWindow = { newWindow: true };
      if (savedTabGroupActions.canOpen(snapshot, newWindow)) {
        savedItems.push({
          label: labels.newWindow,
          action: withSavedGroup(() => savedTabGroupActions.open(newWindow))
        });
      }
      savedItems.push({ label: labels.edit, action: withSavedGroup(edit) });
    } else if (!getUrl()) {
      return;
    }

    const document = tile.ownerDocument;
    const view = document.defaultView;
    openContextMenu({
      document,
      x: event.clientX,
      y: event.clientY,
      items: snapshot ? savedItems : [
        {
          label: labels.open,
          action: withCurrentUrl(url => {
            if (opensInNewTab()) {
              view.open(url, '_blank', 'noopener');
            } else {
              view.location.assign(url);
            }
          })
        },
        {
          label: labels.newWindow,
          action: withCurrentUrl(url => {
            if (typeof view.chrome?.windows?.create === 'function') {
              view.chrome.windows.create({ url });
            } else {
              view.open(url, '_blank', 'popup,noopener');
            }
          })
        },
        { label: labels.edit, action: withCurrentUrl(() => edit()) }
      ]
    });
    event.preventDefault();
    event.stopPropagation();
  });
};

export const bindGroupContextMenu = (header, { isVisible, label, action }) => {
  header.addEventListener('contextmenu', event => {
    if (event.defaultPrevented || !isVisible()) {
      return;
    }

    const control = event.target.closest?.(headerControl);
    if (control && header.contains(control)) {
      return;
    }

    openContextMenu({
      document: header.ownerDocument,
      x: event.clientX,
      y: event.clientY,
      items: [{ label, action }]
    });
    event.preventDefault();
  });
};
