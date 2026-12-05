import { message } from '../../message';

import { data } from '../../data';
import { cloudSync } from '../../cloudSync';
import { menu } from '../../menu';

import * as form from '../../form';

import { Button } from '../../button';
import { Alert } from '../../alert';
import { DropFile } from '../../dropFile';
import { Link } from '../../link';

import { Control_checkbox } from '../../control/checkbox';
import { Control_select } from '../../control/select';
import { Control_helperText } from '../../control/helperText';
import { Control_inputButton } from '../../control/inputButton';

import { node } from '../../../utility/node';

const dataSetting = {};

dataSetting.control = {
  restore: {},
  backup: {},
  clear: {}
};

dataSetting.restore = (parent) => {

  dataSetting.control.restore.restoreElement = new Control_inputButton({
    id: 'restore-data',
    type: 'file',
    buttonHideInput: true,
    labelText: message.get('menuContentDataRestoreFile'),
    inputButtonStyle: ['line'],
    action: () => {
      data.import.file({
        fileList: dataSetting.control.restore.restoreElement.input.files,
        feedback: dataSetting.control.restore.feedback,
        input: dataSetting.control.restore.restoreElement
      });
    }
  });

  dataSetting.control.restore.paste = new Button({
    text: message.get('menuContentDataRestoreClipboard'),
    style: ['line'],
    func: () => {
      data.import.paste({
        feedback: dataSetting.control.restore.feedback,
      });
    }
  });

  dataSetting.control.restore.restoreHelper = new Control_helperText({
    text: [message.get('menuContentDataRestoreHelperPara1')]
  });

  dataSetting.control.restore.feedback = form.feedback();

  data.feedback.clear.render(dataSetting.control.restore.feedback);

  data.feedback.empty.render(dataSetting.control.restore.feedback);

  dataSetting.control.restore.drop = new DropFile({
    heading: message.get('menuContentDataRestoreDrop'),
    dropAaction: () => {
      data.import.drop({
        fileList: dataSetting.control.restore.drop.files,
        feedback: dataSetting.control.restore.feedback,
      });
    },
    children: [
      dataSetting.control.restore.restoreElement.button,
      dataSetting.control.restore.paste.button
    ]
  });

  parent.appendChild(
    node('div', [
      dataSetting.control.restore.drop.wrap(),
      form.wrap({
        children: [
          dataSetting.control.restore.feedback
        ]
      }),
      dataSetting.control.restore.restoreHelper.wrap()
    ])
  );

};

dataSetting.backup = (parent) => {

  dataSetting.control.backup.export = new Button({
    text: message.get('menuContentDataBackupFile'),
    style: ['line'],
    func: () => {
      data.export();
    }
  });

  dataSetting.control.backup.copy = new Button({
    text: message.get('menuContentDataBackupClipboard'),
    style: ['line'],
    func: () => {
      navigator.clipboard.writeText(JSON.stringify(data.load()));
    }
  });

  dataSetting.control.backup.exportHelper = new Control_helperText({
    text: [
      message.get('menuContentDataBackupHelperPara1'),
      message.get('menuContentDataBackupHelperPara2')
    ]
  });

  parent.appendChild(
    node('div', [
      form.wrap({
        children: [
          form.inline({
            gap: 'small',
            equalGap: true,
            wrap: true,
            children: [
              dataSetting.control.backup.export.wrap(),
              dataSetting.control.backup.copy.wrap()
            ]
          })
        ]
      }),
      dataSetting.control.backup.exportHelper.wrap()
    ])
  );

};

dataSetting.clear = (parent) => {

  dataSetting.control.clear.all = new Button({
    text: message.get('menuContentDataClearAll'),
    style: ['line'],
    func: () => {
      menu.close();
      data.clear.all.render();
    }
  });

  dataSetting.control.clear.partial = new Button({
    text: message.get('menuContentDataClearPartial'),
    style: ['line'],
    func: () => {
      menu.close();
      data.clear.partial.render();
    }
  });

  dataSetting.control.clear.link = new Link({
    text: message.get('menuContentDataClearAlertLink'),
    href: '#menu-content-item-backup'
  });

  dataSetting.control.clear.alert = new Alert({
    iconName: 'warning',
    children: [
      node(`p:${message.get('menuContentDataClearAlertPara') || 'Text'}|class:small`),
      node('p|class:small', dataSetting.control.clear.link.link())
    ]
  });

  dataSetting.control.clear.helper = new Control_helperText({
    text: [
      message.get('menuContentDataClearHelperPara1'),
      message.get('menuContentDataClearHelperPara2')
    ]
  });

  parent.appendChild(
    node('div', [
      form.wrap({
        children: [
          form.inline({
            gap: 'small',
            equalGap: true,
            wrap: true,
            children: [
              dataSetting.control.clear.all.wrap(),
              dataSetting.control.clear.partial.wrap()
            ]
          })
        ]
      }),
      dataSetting.control.clear.alert.wrap(),
      dataSetting.control.clear.helper.wrap()
    ])
  );

};

let updateSyncStatus;

dataSetting.sync = parent => {
  const model = { enabled: cloudSync.status().enabled };
  const status = node('p|role:status,class:small');
  const errors = node('p|class:small');
  const recovery = node('div');
  const choices = node('div');
  choices.append(...['cloud', 'device'].map(choice => new Button({
    text: message.get(choice === 'cloud' ? 'cloudSyncUseCloud' : 'cloudSyncUseDevice'),
    style: ['line'],
    func: () => cloudSync.chooseInitial(choice)
  }).button));
  const helper = new Control_helperText({ text: [message.get('cloudSyncHelp')] });
  const checkbox = new Control_checkbox({
    object: model,
    path: 'enabled',
    id: 'cloud-sync-enabled',
    labelText: message.get('cloudSyncEnable'),
    action: () => {
      try {
        cloudSync.enable(model.enabled);
      } catch (error) {
        errors.textContent = error.message;
      }
    }
  });

  if (!updateSyncStatus) cloudSync.events.addEventListener('status', () => updateSyncStatus());
  let displayedFiles = '';
  updateSyncStatus = () => {
    const current = cloudSync.status();
    model.enabled = current.enabled;
    checkbox.update();
    const code = current.code[0].toUpperCase() + current.code.slice(1);
    status.textContent = message.get('cloudSyncStatus' + code);
    errors.textContent = current.detail ?? '';
    choices.hidden = current.code !== 'choose';
    const files = cloudSync.conflictFiles();
    if (JSON.stringify(files) === displayedFiles) return;
    displayedFiles = JSON.stringify(files);
    recovery.replaceChildren();
    if (files.length) {
      const select = new Control_select({
        id: 'cloud-sync-backup',
        labelText: message.get('cloudSyncBackup'),
        option: files.map((key, index) => key.endsWith('.previous')
          ? message.get('cloudSyncPrevious') : String(index + 1))
      });
      const download = new Button({
        text: message.get('cloudSyncDownload'),
        style: ['line'],
        func: () => {
          const key = files[select.selected()];
          const url = URL.createObjectURL(new Blob([cloudSync.conflict(key)], { type: 'application/json' }));
          const link = document.createElement('a');
          link.href = url;
          link.download = 'deepNight-cloud-sync-backup-' + (select.selected() + 1) + '.json';
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
      });
      const remove = new Button({
        text: message.get('cloudSyncRemoveBackup'),
        style: ['line'],
        func: () => {
          if (window.confirm(message.get('cloudSyncConfirmRemoveBackup'))) {
            cloudSync.removeBackup(files[select.selected()]);
          }
        }
      });
      recovery.append(select.wrap(), download.button, remove.button);
    }
  };

  parent.append(checkbox.wrap(), helper.wrap(), status, errors, choices, recovery);
  updateSyncStatus();
};

export { dataSetting };
