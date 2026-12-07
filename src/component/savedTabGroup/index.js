import { bookmark } from '../bookmark';
import { Control_select } from '../control/select';
import { message } from '../message';
import { Modal } from '../modal';
import { complexNode } from '../../utility/complexNode';
import { captureTabGroup } from './model.mjs';

let capturing = false;

function notice(key) {
  new Modal({
    heading: message.get('savedTabGroupAdd'),
    content: complexNode({ tag: 'p', text: message.get(key) }),
    cancelText: false,
    width: 'small'
  }).open();
}

export async function saveTabGroup(browser) {
  try {
    const source = await browser.tabs.getCurrent();
    if (!Number.isInteger(source?.windowId) || source.windowId < 0) throw new Error('No current window');
    const groups = await browser.tabGroups.query({ windowId: source.windowId });
    if (!groups.length) {
      notice('savedTabGroupNone');
      return;
    }

    const groupTitle = entry => entry.title || message.get('savedTabGroupUntitled');
    const select = new Control_select({
      object: false,
      id: 'saved-tab-group',
      labelText: message.get('savedTabGroupSelect'),
      option: groups.map(groupTitle)
    });
    new Modal({
      heading: message.get('savedTabGroupAdd'),
      content: select.wrap(),
      successText: message.get('bookmarkAddSuccessText'),
      cancelText: message.get('bookmarkAddCancelText'),
      width: 'small',
      successAction: async () => {
        if (capturing) return;
        capturing = true;
        try {
          const entry = groups[select.selected()];
          const snapshot = await captureTabGroup(browser, { ...entry, windowId: source.windowId });
          if (snapshot) bookmark.add.render({ savedTabGroup: snapshot });
          else notice('savedTabGroupPermission');
        } catch {
          notice('savedTabGroupCaptureError');
        } finally {
          capturing = false;
        }
      }
    }).open();
  } catch {
    notice('savedTabGroupCaptureError');
  }
}
