import { message } from '../message';

import { state } from '../state';
import { data } from '../data';
import { bookmark } from '../bookmark';
import { group } from '../group';
import { groupAndBookmark } from '../groupAndBookmark';

import { Button } from '../button';
import { Video } from '../video';
import { Modal } from '../modal';
import { StagedBookmark } from '../stagedBookmark';
import { StagedGroup } from '../stagedGroup';
import { BookmarkForm } from '../bookmarkForm';
import { createTabGroupEditor } from '../savedTabGroup/compose';
import { renderFavicons } from './favicon.mjs';
import { savedGroupClickOptions } from './savedGroupClick.mjs';
import { canOpenSavedTabGroup, openSavedTabGroup } from '../savedTabGroup/model.mjs';
import { bindBookmarkContextMenu } from '../groupArea/contextMenu.mjs';

import { node } from '../../utility/node';
import { complexNode } from '../../utility/complexNode';
import { isValidString } from '../../utility/isValidString';
import { trimString } from '../../utility/trimString';

const BookmarkTile = function({
  bookmarkData = {},
  preview = false
} = {}) {

  this.data = bookmarkData;

  this.element = {
    bookmark: node('div|class:bookmark'),
    front: node('div|class:bookmark-front'),
    back: node('div|class:bookmark-back'),
    content: {
      link: node('a|class:bookmark-link,tabindex:1'),
      display: {
        wrap: node('div|class:bookmark-display-wrap'),
        display: node('div|class:bookmark-display'),
        visual: {
          visual: node('div|class:bookmark-display-visual'),
          letter: complexNode({ tag: 'div', text: bookmarkData.link.display.visual.letter.text, attr: [{ key: 'class', value: 'bookmark-display-visual-letter' }] }),
          icon: node('div|class:bookmark-display-visual-icon'),
          faIcon: node('div|class:' + bookmarkData.link.display.visual.icon.prefix + ' fa-' + bookmarkData.link.display.visual.icon.name),
          image: node('div|class:bookmark-display-visual-image')
        },
        name: {
          name: node('div|class:bookmark-display-name'),
          text: complexNode({ tag: 'div', text: bookmarkData.link.display.name.text, attr: [{ key: 'class', value: 'bookmark-display-name-text' }] })
        }
      },
      background: {
        wrap: node('div|class:bookmark-background-wrap'),
        image: node('div|class:bookmark-background-image'),
        video: node('div|class:bookmark-background-video')
      }
    },
    url: {
      url: node('div|class:bookmark-url'),
      text: node('span|class:bookmark-url-text')
    },
    control: node('div|class:bookmark-control')
  };

  if (preview) { this.element.bookmark.classList.add('bookmark-preview'); }

  const savedGroupOpenOptions = options => ({
    ...options,
    reuseCurrentTab: options?.reuseCurrentTab ?? (!options?.newWindow && !state.get.current().bookmark.newTab)
  });

  let opening = false;
  const openGroup = async options => {
    if (opening || state.get.current().bookmark.edit) return;
    opening = true;
    try {
      await openSavedTabGroup(globalThis.chrome, bookmarkData.link.savedTabGroup, savedGroupOpenOptions(options));
    } catch {
      new Modal({
        heading: message.get('savedTabGroupOpen'),
        content: complexNode({ tag: 'p', text: message.get('savedTabGroupOpenError') }),
        cancelText: false,
        width: 'small'
      }).open();
    } finally {
      opening = false;
    }
  };

  if (!preview && bookmarkData.link.savedTabGroup) {
    const platform = navigator.userAgentData?.platform || navigator.platform;
    const isMac = /^Mac/i.test(platform);
    const handleGroupClick = event => {
      const options = savedGroupClickOptions(event, isMac);
      if (!options) return;
      event.preventDefault();
      openGroup(options);
    };
    this.element.content.link.addEventListener('click', handleGroupClick);
    this.element.content.link.addEventListener('auxclick', handleGroupClick);
  }

  const editBookmark = () => {

    const newBookmarkData = new StagedBookmark();

    newBookmarkData.link = JSON.parse(JSON.stringify(bookmarkData.link));

    newBookmarkData.position = JSON.parse(JSON.stringify(bookmarkData.position));

    newBookmarkData.type.existing = true;

    const originalGroup = newBookmarkData.link.savedTabGroup;
    const editor = originalGroup ? createTabGroupEditor(globalThis.chrome, originalGroup) : null;
    const bookmarkForm = new BookmarkForm({ bookmarkData: newBookmarkData, tabGroupEditor: editor?.content });
    editor?.onChange(draft => bookmarkForm.preview.update.tabGroup(draft));
    const status = node('p|role:status');
    status.hidden = true;

    const editModal = new Modal({
      heading: isValidString(newBookmarkData.link.display.name.text) ? `${message.get('bookmarkEditHeadingName')} ${newBookmarkData.link.display.name.text}` : message.get('bookmarkEditHeadingUnnamed'),
      content: bookmarkForm.form(),
      successText: message.get('bookmarkEditSuccessText'),
      cancelText: message.get('bookmarkEditCancelText'),
      width: (state.get.current().bookmark.style === 'block') ? 60 : 70,
      maxHeight: true,
      openAction: () => {
        if (editor) editModal.element.control.prepend(status);
      },
      successAction: () => {
        if (editor) {
          const snapshot = editor.snapshot();
          const { group: groupIndex, item } = newBookmarkData.position.origin;
          if (!snapshot || bookmark.all[groupIndex]?.items[item] !== bookmarkData.link) {
            status.textContent = message.get(snapshot ? 'composeTabEditConflict' : 'composeTabInvalid');
            status.hidden = false;
            return false;
          }
          const link = newBookmarkData.link;
          const name = link.display.name;
          const letter = link.display.visual.letter;
          const oldNames = originalGroup.title
            ? [originalGroup.title]
            : ['en_GB', 'ko'].map(language => message.get('savedTabGroupUntitled', language));
          if (oldNames.includes(name.text)) {
            const initial = value => Array.from(value).slice(0, 2).join('');
            const nextName = snapshot.title || message.get('savedTabGroupUntitled');
            if (letter.text === initial(name.text)) letter.text = initial(nextName);
            name.text = nextName;
          }
          link.savedTabGroup = snapshot;
          link.url = snapshot.units[0][0].url;
        }

        switch (newBookmarkData.group.destination) {
          case 'new': {
            newBookmarkData.position.destination.group = bookmark.all.length;

            const newGroupData = new StagedGroup();

            newGroupData.newGroup({
              name: newBookmarkData.group.name
            });

            group.item.mod.add(newGroupData);

            break;
          }
        }

        bookmark.item.mod.edit(newBookmarkData);

        bookmark.item.mod.propagate(newBookmarkData);

        groupAndBookmark.render();

        data.save();

      }
    });

    editModal.open();

    bookmarkForm.tab.update();

  };

  this.control = {};

  this.control.button = {
    edit: new Button({
      text: message.get('bookmarkTileControlEdit'),
      srOnly: true,
      iconName: 'edit',
      style: ['link'],
      title: message.get('bookmarkTileControlEdit'),
      classList: ['bookmark-control-button', 'bookmark-control-edit'],
      func: editBookmark
    }),
    remove: new Button({
      text: message.get('bookmarkTileControlRemove'),
      srOnly: true,
      iconName: 'cross',
      style: ['link'],
      title: message.get('bookmarkTileControlRemove'),
      classList: ['bookmark-control-button', 'bookmark-control-remove'],
      func: () => {

        const removeModal = new Modal({
          heading: isValidString(bookmarkData.link.display.name.text) ? `${message.get('bookmarkRemoveHeadingName')} ${bookmarkData.link.display.name.text}` : message.get('bookmarkRemoveHeadingUnnamed'),
          content: message.get('bookmarkRemoveContent'),
          successText: message.get('bookmarkRemoveSuccessText'),
          cancelText: message.get('bookmarkRemoveCancelText'),
          width: 'small',
          successAction: () => {

            bookmark.item.mod.remove(bookmarkData);

            groupAndBookmark.render();

            data.save();

          }
        });

        removeModal.open();

      }
    })
  };

  this.control.disable = () => {

    for (var key in this.control.button) {
      this.control.button[key].disable();
    }

    updateLink();

  };

  this.control.enable = () => {

    for (var key in this.control.button) {
      this.control.button[key].enable();
    }

    updateLink();

  };

  const updateLink = () => {
    const link = this.element.content.link;
    const editing = !preview && state.get.current().bookmark.edit;
    const canMove = editing && !state.get.current().search;
    const hasUrl = !preview && !bookmarkData.link.savedTabGroup && isValidString(bookmarkData.link.url);
    link.classList.toggle('bookmark-drag-handle', canMove);
    if (editing) {
      link.removeAttribute('href');
      link.removeAttribute('target');
      link.draggable = false;
      link.setAttribute('role', 'group');
      link.setAttribute('aria-label', bookmarkData.link.display.name.text || bookmarkData.link.url);
    } else {
      link.removeAttribute('role');
      link.removeAttribute('aria-label');
      link.removeAttribute('draggable');
      link.setAttribute('href', hasUrl ? trimString(bookmarkData.link.url) : '#');
      if (!preview && !bookmarkData.link.savedTabGroup && state.get.current().bookmark.newTab) {
        link.setAttribute('target', '_blank');
      } else {
        link.removeAttribute('target');
      }
    }
  };

  this.style = (newBookmarkData) => {

    if (newBookmarkData) {
      bookmarkData = newBookmarkData;
    }

    updateLink();

    if (!preview) {
      this.element.bookmark.style.setProperty('--bookmark-transition-delay', bookmarkData.position.origin.item);
    }

    this.element.bookmark.style.setProperty('--theme-bookmark-item-opacity', bookmarkData.link.color.opacity);

    if (bookmarkData.link.color.opacity < 100) {
      this.element.bookmark.style.setProperty('--bookmark-clip-padding', 0);
    }

    if (bookmarkData.link.color.opacity < 40) {

      this.element.bookmark.classList.add('is-bookmark-opacity-low');

    } else {

      this.element.bookmark.classList.remove('is-bookmark-opacity-low');

    }

    if (preview) {
      const alignment = ['top-left', 'top-center', 'top-right', 'center-left', 'center-center', 'center-right', 'bottom-left', 'bottom-center', 'bottom-right'];

      alignment.forEach((item) => {
        this.element.bookmark.classList.remove('is-bookmark-alignment-' + item);
      });
      const order = ['visual-name', 'name-visual'];

      order.forEach((item) => {
        this.element.bookmark.classList.remove('is-bookmark-order-' + item);
      });
      const direction = ['vertical', 'horizontal'];

      direction.forEach((item) => {
        this.element.bookmark.classList.remove('is-bookmark-direction-' + item);
      });
    }

    this.element.bookmark.classList.add('is-bookmark-alignment-' + bookmarkData.link.display.alignment);

    this.element.bookmark.classList.add('is-bookmark-order-' + bookmarkData.link.display.order);

    this.element.bookmark.classList.add('is-bookmark-direction-' + bookmarkData.link.display.direction);

    this.element.bookmark.style.setProperty('--bookmark-display-translate-x', bookmarkData.link.display.translate.x);

    this.element.bookmark.style.setProperty('--bookmark-display-translate-y', bookmarkData.link.display.translate.y);

    this.element.bookmark.style.setProperty('--bookmark-display-rotate', bookmarkData.link.display.rotate);

    this.element.bookmark.style.setProperty('--bookmark-display-gutter', bookmarkData.link.display.gutter);

    this.element.bookmark.style.setProperty('--bookmark-display-visual-size', bookmarkData.link.display.visual.size);

    this.element.bookmark.style.setProperty('--bookmark-display-visual-image-url', 'url("' + trimString(bookmarkData.link.display.visual.image.url) + '")');

    this.element.bookmark.style.setProperty('--bookmark-display-name-size', bookmarkData.link.display.name.size);

    this.element.bookmark.style.setProperty('--bookmark-border', bookmarkData.link.border);

    if (bookmarkData.link.accent.by == 'custom') {

      this.element.bookmark.style.setProperty('--theme-accent-rgb-r', bookmarkData.link.accent.rgb.r);

      this.element.bookmark.style.setProperty('--theme-accent-rgb-g', bookmarkData.link.accent.rgb.g);

      this.element.bookmark.style.setProperty('--theme-accent-rgb-b', bookmarkData.link.accent.rgb.b);

      this.element.bookmark.style.setProperty('--theme-accent', 'var(--theme-accent-rgb-r), var(--theme-accent-rgb-g), var(--theme-accent-rgb-b)');

      this.element.bookmark.style.setProperty('--theme-accent-text', '0, 0%, calc(((((var(--theme-accent-rgb-r) * var(--theme-t-r)) + (var(--theme-accent-rgb-g) * var(--theme-t-g)) + (var(--theme-accent-rgb-b) * var(--theme-t-b))) / 255) - var(--theme-t)) * -10000000%)');

      this.element.bookmark.style.setProperty('--bookmark-display-visual-color', 'var(--theme-accent)');

    }

    if (bookmarkData.link.display.visual.shadow.size > 0) {

      this.element.bookmark.style.setProperty('--bookmark-display-visual-shadow-size', bookmarkData.link.display.visual.shadow.size);

      this.element.bookmark.style.setProperty('--bookmark-display-visual-shadow-offset', '0.1');

      this.element.bookmark.style.setProperty('--bookmark-display-visual-shadow-blur', '0.1');

      this.element.bookmark.style.setProperty('--bookmark-display-visual-shadow-opacity', '0.1');

      this.element.bookmark.style.setProperty(
        '--bookmark-display-visual-shadow',
        '0 ' +
        'calc(var(--bookmark-display-visual-shadow-size) * calc(calc(var(--bookmark-display-visual-shadow-offset) * 8)) * 0.01em) ' +
        'calc(var(--bookmark-display-visual-shadow-size) * calc(calc(var(--bookmark-display-visual-shadow-blur) * 8))  * 0.01em)' +
        'rgba(0, 0, 0, calc(var(--bookmark-display-visual-shadow-size) * calc(calc(var(--bookmark-display-visual-shadow-opacity) / 25) * 1))), ' +
        '0 ' +
        'calc(var(--bookmark-display-visual-shadow-size) * calc(calc(var(--bookmark-display-visual-shadow-offset) * 16)) * 0.01em) ' +
        'calc(var(--bookmark-display-visual-shadow-size) * calc(calc(var(--bookmark-display-visual-shadow-blur) * 16))  * 0.01em)' +
        'rgba(0, 0, 0, calc(var(--bookmark-display-visual-shadow-size) * calc(calc(var(--bookmark-display-visual-shadow-opacity) / 25) * 2))), ' +
        '0 ' +
        'calc(var(--bookmark-display-visual-shadow-size) * calc(calc(var(--bookmark-display-visual-shadow-offset) * 32)) * 0.01em) ' +
        'calc(var(--bookmark-display-visual-shadow-size) * calc(calc(var(--bookmark-display-visual-shadow-blur) * 32))  * 0.01em)' +
        'rgba(0, 0, 0, calc(var(--bookmark-display-visual-shadow-size) * calc(calc(var(--bookmark-display-visual-shadow-opacity) / 25) * 3)))'
      );

    } else {

      this.element.bookmark.style.removeProperty('--bookmark-display-visual-shadow-size');

      this.element.bookmark.style.removeProperty('--bookmark-display-visual-shadow-offset');

      this.element.bookmark.style.removeProperty('--bookmark-display-visual-shadow-blur');

      this.element.bookmark.style.removeProperty('--bookmark-display-visual-shadow-opacity');

      this.element.bookmark.style.removeProperty('--bookmark-display-visual-shadow');

    }

    if (bookmarkData.link.color.by == 'custom') {

      this.element.bookmark.style.setProperty('--theme-color-r', bookmarkData.link.color.rgb.r);

      this.element.bookmark.style.setProperty('--theme-color-g', bookmarkData.link.color.rgb.g);

      this.element.bookmark.style.setProperty('--theme-color-b', bookmarkData.link.color.rgb.b);

      this.element.bookmark.style.setProperty('--theme-color-h', bookmarkData.link.color.hsl.h);

      this.element.bookmark.style.setProperty('--theme-color-s', bookmarkData.link.color.hsl.s);

      this.element.bookmark.style.setProperty('--theme-color-l', bookmarkData.link.color.hsl.l);

      this.element.bookmark.style.setProperty('--theme-color', bookmarkData.link.color.hsl.h + ', ' + bookmarkData.link.color.hsl.s + '%, ' + bookmarkData.link.color.hsl.l + '%');

      this.element.bookmark.style.setProperty('--theme-color-text', '0, 0%, calc(((((var(--theme-color-r) * var(--theme-t-r)) + (var(--theme-color-g) * var(--theme-t-g)) + (var(--theme-color-b) * var(--theme-t-b))) / 255) - var(--theme-t)) * -10000000%)');

      this.element.bookmark.style.setProperty('--bookmark-color', 'var(--theme-color)');

      this.element.bookmark.style.setProperty('--bookmark-color-focus-hover', 'var(--theme-color)');

      this.element.bookmark.style.setProperty('--bookmark-display-visual-color-focus-hover', 'var(--theme-color-text)');

      this.element.bookmark.style.setProperty('--bookmark-display-name-color', 'var(--theme-color-text)');

      this.element.bookmark.style.setProperty('--bookmark-display-name-color-focus-hover', 'var(--theme-color-text)');

      this.element.bookmark.style.setProperty('--button-link-text', 'var(--theme-color-text)');

      this.element.bookmark.style.setProperty('--button-link-text-focus-hover', 'var(--theme-color-text)');

      this.element.bookmark.style.setProperty('--button-link-text-active', 'var(--theme-color-text)');

    }

    if (bookmarkData.link.background.show) {
      this.element.bookmark.style.setProperty('--bookmark-background-opacity', bookmarkData.link.background.opacity);

      switch (bookmarkData.link.background.type) {
        case 'image':
          if (isValidString(bookmarkData.link.background.image.url)) {
            this.element.bookmark.style.setProperty('--bookmark-background-image-url', 'url("' + trimString(bookmarkData.link.background.image.url) + '")');
          }
          break;
      }
    }

    if (bookmarkData.link.shape.tall) {
      this.element.bookmark.classList.add('bookmark-tall');
    }

    if (bookmarkData.link.shape.wide) {
      this.element.bookmark.classList.add('bookmark-wide');
    }

  };

  this.assemble = () => {

    if (bookmarkData.link.display.visual.show || bookmarkData.link.display.name.show) {
      if (bookmarkData.link.display.visual.show) {
        switch (bookmarkData.link.display.visual.type) {
          case 'favicon':
            this.element.content.display.visual.visual.appendChild(renderFavicons(bookmarkData.link));
            this.element.content.display.display.appendChild(this.element.content.display.visual.visual);
            break;

          case 'letter':
            if (isValidString(bookmarkData.link.display.visual.letter.text)) {
              const letter = this.element.content.display.visual.letter;
              const text = bookmarkData.link.display.visual.letter.text.trim();
              letter.textContent = text;
              letter.classList.toggle('bookmark-display-visual-emoji', /^(?:\p{RGI_Emoji})+$/v.test(text));
              this.element.content.display.visual.visual.appendChild(letter);
              this.element.content.display.display.appendChild(this.element.content.display.visual.visual);
            }
            break;

          case 'icon':
            if (isValidString(bookmarkData.link.display.visual.icon.name)) {
              this.element.content.display.visual.icon.appendChild(this.element.content.display.visual.faIcon);
              this.element.content.display.visual.visual.appendChild(this.element.content.display.visual.icon);
              this.element.content.display.display.appendChild(this.element.content.display.visual.visual);
            }
            break;

          case 'image':
            if (isValidString(bookmarkData.link.display.visual.image.url)) {
              this.element.content.display.visual.visual.appendChild(this.element.content.display.visual.image);
              this.element.content.display.display.appendChild(this.element.content.display.visual.visual);
            }
            break;
        }
      }

      if (bookmarkData.link.display.name.show && isValidString(bookmarkData.link.display.name.text)) {
        this.element.content.display.name.name.appendChild(this.element.content.display.name.text);
        this.element.content.display.display.appendChild(this.element.content.display.name.name);
      }

      this.element.content.display.wrap.appendChild(this.element.content.display.display);

      this.element.content.link.appendChild(this.element.content.display.wrap);
    }

    if (bookmarkData.link.background.show) {

      switch (bookmarkData.link.background.type) {

        case 'image':

          this.element.content.background.wrap.appendChild(this.element.content.background.image);

          break;

        case 'video':

          this.element.content.background.wrap.appendChild(this.element.content.background.video);

          if (isValidString(bookmarkData.link.background.video.url)) {

            this.video = new Video({
              url: bookmarkData.link.background.video.url
            });

            this.element.content.background.video.appendChild(this.video.video);

            this.bind.add();

          } else {

            this.video = false;

            this.bind.remove();

          }

          break;
      }

      this.element.content.link.appendChild(this.element.content.background.wrap);

    }

    if (bookmarkData.link.savedTabGroup && bookmarkData.link.display.visual.type !== 'favicon') {
      this.element.content.link.appendChild(renderFavicons(bookmarkData.link, true));
    }

    this.element.bookmark.appendChild(this.element.front);

    this.element.bookmark.appendChild(this.element.back);

    this.element.front.appendChild(this.element.content.link);

    this.element.control.appendChild(this.control.button.edit.button);

    this.element.control.appendChild(this.control.button.remove.button);

    this.element.back.appendChild(this.element.control);

    if (isValidString(bookmarkData.link.url)) {

      this.element.url.text.textContent = bookmarkData.link.savedTabGroup ? message.get('savedTabGroupOpen') : trimString(bookmarkData.link.url).replace(/^https?:\/\//i, '').replace('www.', '').replace(/\/+$/, '');

      this.element.url.text.title = bookmarkData.link.savedTabGroup ? message.get('savedTabGroupOpen') : trimString(bookmarkData.link.url);

      this.element.url.url.appendChild(this.element.url.text);

      this.element.back.appendChild(this.element.url.url);

    }

    if (state.get.current().bookmark.edit) {
      this.control.enable();
    } else {
      this.control.disable();
    }

  };

  this.tile = () => {

    return this.element.bookmark;

  };

  this.update = (newBookmarkData) => {

    this.style(newBookmarkData);

  };

  this.bind = {
    add: () => {

      if (this.video) {

        this.video.bind.add();

      }

    },
    remove: () => {

      if (this.video) {

        this.video.bind.remove();

      }

    }
  };

  this.clear = () => {

    this.bind.remove();

  };

  this.video = false;

  bindBookmarkContextMenu(this.element.bookmark, {
    preview,
    getLink: () => bookmarkData.link,
    opensInNewTab: () => state.get.current().bookmark.newTab,
    labels: {
      open: message.get('bookmarkContextMenuOpen'),
      newWindow: message.get('bookmarkContextMenuNewWindow'),
      edit: message.get('bookmarkContextMenuEdit')
    },
    edit: editBookmark,
    savedTabGroupActions: {
      canOpen: (snapshot, options) => canOpenSavedTabGroup(globalThis.chrome, snapshot, savedGroupOpenOptions(options)),
      open: openGroup
    }
  });

  this.assemble();

  this.style();

};

export { BookmarkTile };
