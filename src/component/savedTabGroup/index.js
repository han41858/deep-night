import { bookmark } from '../bookmark';
import { Control_select } from '../control/select';
import { message } from '../message';
import { Modal } from '../modal';
import { complexNode } from '../../utility/complexNode';
import { snapshotTabGroup } from './model.mjs';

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
    const granted = await browser.permissions.request({ permissions: ['tabs'] });
    if (!granted) {
      notice('savedTabGroupPermission');
      return;
    }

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
        try {
          const entry = groups[select.selected()];
          const tabs = await browser.tabs.query({ windowId: source.windowId, groupId: entry.id });
          const snapshot = snapshotTabGroup(groupTitle(entry), tabs);
          bookmark.add.render({ savedTabGroup: snapshot });
        } catch {
          notice('savedTabGroupCaptureError');
        }
      }
    }).open();
  } catch {
    notice('savedTabGroupCaptureError');
  }
}
