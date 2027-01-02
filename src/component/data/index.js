import { localSnapshotWriter } from './localSnapshot.mjs';
import { withoutSearchState } from './searchState.mjs';
import { message } from '../message';
import { cloudSync, initCloudSync } from '../cloudSync';

import { state } from '../state';
import { bookmark } from '../bookmark';
import { menu } from '../menu';
import { version } from '../version';
import { update } from '../update';
import { APP_NAME } from '../../constant';

import { Modal } from '../modal';
import { ImportForm } from '../importForm';

import { node } from '../../utility/node';
import { complexNode } from '../../utility/complexNode';
import { BackupError, backupClipboard, createBackup, readBackup } from './backup.mjs';
import { clearChildNode } from '../../utility/clearChildNode';

const data = {};

data.set = (key, data) => {
  window.localStorage.setItem(key, data);
};

data.get = (key) => {
  return window.localStorage.getItem(key);
};

data.import = {
  state: {
    setup: { include: true },
    bookmark: { include: true, type: 'restore' },
    theme: { include: true }
  },
  reset: () => {
    data.import.state.setup.include = true;

    data.import.state.bookmark.include = true;

    data.import.state.bookmark.type = 'restore';

    data.import.state.theme.include = true;
  },
  file: ({
    fileList = false,
    feedback = false,
    input = false
  } = {}) => {
    if (fileList.length > 0) {
      data.validate.file({
        fileList: fileList,
        feedback: feedback,
        input: input
      });
    }
  },
  drop: ({
    fileList = false,
    feedback = false
  }) => {
    if (fileList.length > 0) {
      data.validate.file({
        fileList: fileList,
        feedback: feedback
      });
    }
  },
  paste: ({
    clipboardData = false,
    feedback = false
  }) => {
    data.validate.paste({
      clipboardData: clipboardData,
      feedback: feedback
    });
  },
  render: (dataToCheck, original) => {
    const importForm = new ImportForm({
      dataToImport: dataToCheck,
      state: data.import.state
    });

    const importModal = new Modal({
      heading: message.get('dataRestoreHeading'),
      content: node('div', [
        importForm.form(),
        ...(cloudSync?.status().enabled ? [complexNode({
          tag: 'p', text: message.get('backupSyncWarning')
        })] : [])
      ]),
      successText: message.get('dataRestoreSuccessText'),
      cancelText: message.get('dataRestoreCancelText'),
      width: 'small',
      successAction: () => {
        if (data.import.state.setup.include || data.import.state.theme.include || data.import.state.bookmark.include) {
          if (original.version !== dataToCheck.version) data.backup(original);
          data.restore(structuredClone(dataToCheck));

          replaceSnapshot(currentSnapshot()).then(data.reload.render);
        }

        data.import.reset();
      },
      cancelAction: () => { data.import.reset(); },
      closeAction: () => { data.import.reset(); }
    });

    importModal.open();
  }
};

const activeImports = new WeakMap();

async function importBackup(source, filename, feedback) {
  const request = Symbol();
  activeImports.set(feedback, request);
  data.feedback.clear.render(feedback);
  try {
    const snapshot = await readBackup(await source(), state.get.default(), version.number);
    const checked = snapshot.version === version.number ? snapshot : data.update(structuredClone(snapshot));
    if (!checked?.state?.header || !Array.isArray(checked.bookmark)
      || checked.bookmark.some(group => !Array.isArray(group?.items))) {
      throw new BackupError('backupInvalid');
    }
    if (activeImports.get(feedback) !== request) return;
    data.feedback.clear.render(feedback);
    data.feedback.success.render(feedback, filename, () => {
      if (activeImports.get(feedback) !== request) return;
      menu.close();
      data.import.render(checked, snapshot);
    });
  } catch (error) {
    if (activeImports.get(feedback) !== request) return;
    data.feedback.clear.render(feedback);
    data.feedback.fail.render(feedback, filename, error instanceof BackupError ? error.code : 'backupInvalid');
  }
}

data.validate = {
  paste: ({ feedback }) => importBackup(
    () => navigator.clipboard.readText(), message.get('backupClipboardSource'), feedback
  ),
  file: async ({ fileList, feedback, input }) => {
    const file = fileList[0];
    try {
      await importBackup(() => file, file.name, feedback);
    } finally {
      if (input?.input) input.input.value = '';
    }
  }
};

function currentBackup() {
  return createBackup(data.load() || defaultSnapshot(), state.get.default());
}

function showBackupError(error) {
  new Modal({
    heading: message.get('backupExportError'),
    content: complexNode({
      tag: 'p', text: message.get(error instanceof BackupError ? error.code : 'backupExportError')
    }),
    cancelText: false,
    width: 'small'
  }).open();
}

data.export = async () => {
  try {
    const { blob, filename } = await currentBackup();
    const url = URL.createObjectURL(blob);
    const link = Object.assign(document.createElement('a'), { href: url, download: filename });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    showBackupError(error);
  }
};

data.copyBackup = async () => {
  try {
    if (typeof ClipboardItem === 'function' && navigator.clipboard.write) {
      const text = currentBackup().then(backupClipboard).then(value => new Blob([value], { type: 'text/plain' }));
      // Start the clipboard operation within the click's user activation.
      await Promise.all([text, navigator.clipboard.write([new ClipboardItem({ 'text/plain': text })])]);
    } else {
      await navigator.clipboard.writeText(await backupClipboard(await currentBackup()));
    }
  } catch (error) {
    showBackupError(error);
  }
};

data.remove = (key) => {
  window.localStorage.removeItem(key);
};

data.backup = (dataToBackup) => {
  if (dataToBackup) {
    data.set(APP_NAME + 'Backup', JSON.stringify(dataToBackup));

    console.log('data version ' + dataToBackup.version + ' backed up');
  }
};

data.update = (dataToUpdate) => {
  if (dataToUpdate.version !== version.number) {
    dataToUpdate = update.run(dataToUpdate);
  } else {
    console.log('data version:', version.number, 'no need to run update');
  }

  return dataToUpdate;
};

data.restore = (dataToRestore) => {
  if (dataToRestore) {
    console.log('data found to load');

    if (data.import.state.setup.include) {
      state.set.restore.setup(dataToRestore);
    }

    if (data.import.state.theme.include) {
      state.set.restore.theme(dataToRestore);
    }

    if (data.import.state.bookmark.include) {
      switch (data.import.state.bookmark.type) {
        case 'restore':
          bookmark.restore(dataToRestore);
          break;

        case 'append':
          bookmark.append(dataToRestore);
          break;
      }
    }
  } else {
    console.log('no data found to load');

    state.set.default();
  }
};

const defaultSnapshot = () => ({
  [APP_NAME]: true,
  version: version.number,
  state: state.get.default(),
  bookmark: []
});

let localWriter;
const generationKey = APP_NAME + '.localSnapshotGeneration';

const currentSnapshot = () => withoutSearchState({
  [APP_NAME]: true,
  version: version.number,
  state: state.get.current(),
  bookmark: bookmark.all
});

const writeSnapshot = snapshot => data.set(APP_NAME, JSON.stringify(withoutSearchState(snapshot)));

const replaceSnapshot = snapshot => localWriter.replace(() => {
  writeSnapshot(cloudSync ? cloudSync.save(snapshot) : snapshot);
});

data.save = () => {
  const snapshot = structuredClone(currentSnapshot());
  return localWriter.save(snapshot, candidate => {
    if (!cloudSync) return;
    if (cloudSync.status().enabled) return cloudSync.save(candidate);
    cloudSync.save(candidate);
  }).catch(error => {
    console.error('Local settings could not be saved', error.name);
  });
};

data.load = () => {
  if (data.get(APP_NAME) !== null && data.get(APP_NAME) !== undefined) {
    let dataToLoad = JSON.parse(data.get(APP_NAME));

    if (dataToLoad.version !== version.number) {
      data.backup(dataToLoad);

      dataToLoad = data.update(dataToLoad);
    }

    return withoutSearchState(dataToLoad);
  } else {
    return false;
  }
};

data.wipe = {
  all: () => localWriter.replace(() => {
    cloudSync?.reset();
    data.remove(APP_NAME);
  }).then(data.reload.render),
  partial: () => localWriter.replace(() => {
    cloudSync?.reset();
    bookmark.reset();
    writeSnapshot({ ...defaultSnapshot(), bookmark: bookmark.all });
  }).then(data.reload.render)
};

data.reload = {
  render: () => {
    window.location.reload();
  }
};

data.clear = {
  all: {
    render: () => {
      const clearModal = new Modal({
        heading: message.get('dataClearAllHeading'),
        content: node('div', [
          node(`p:${message.get('dataClearAllContentPara1')}`),
          node(`p:${message.get('dataClearAllContentPara2')}`),
          ...(cloudSync ? [node(`p:${message.get('cloudSyncClearWarning')}`)] : [])
        ]),
        successText: message.get('dataClearAllSuccessText'),
        cancelText: message.get('dataClearAllCancelText'),
        width: 'small',
        successAction: () => {
          data.wipe.all();
        }
      });

      clearModal.open();
    }
  },
  partial: {
    render: () => {
      const clearModal = new Modal({
        heading: message.get('dataClearPartialHeading'),
        content: node('div', [
          node(`p:${message.get('dataClearPartialContentPara1')}`),
          node(`p:${message.get('dataClearPartialContentPara2')}`),
          ...(cloudSync ? [node(`p:${message.get('cloudSyncClearWarning')}`)] : [])
        ]),
        successText: message.get('dataClearPartialSuccessText'),
        cancelText: message.get('dataClearPartialCancelText'),
        width: 35,
        successAction: () => {
          data.wipe.partial();
        }
      });

      clearModal.open();
    }
  }
};

data.feedback = {};

data.feedback.empty = {
  render: (feedback) => {
    feedback.appendChild(node(`p:${message.get('dataFeedbackEmpty') || 'Text'}|class:muted small`));
  }
};

data.feedback.clear = {
  render: (feedback) => {
    clearChildNode(feedback);
  }
};

data.feedback.success = {
  render: (feedback, filename, action) => {
    feedback.appendChild(node(`p:${message.get('dataFeedbackSuccess')}|class:muted small`));

    feedback.appendChild(complexNode({ tag: 'p', text: filename }));

    if (action) {
      data.feedback.animation.set.render(feedback, 'is-pop', action);
    }
  }
};

data.feedback.fail = {
  render: (feedback, filename, code) => {
    feedback.appendChild(complexNode({ tag: 'p', text: message.get(code) }));
    feedback.appendChild(complexNode({ tag: 'p', text: filename }));
    data.feedback.animation.set.render(feedback, 'is-shake');
  }
};

data.feedback.animation = {
  set: {
    render: (feedback, animationClass, action) => {
      feedback.classList.add(animationClass);

      const animationEndAction = () => {
        if (action) {
          action();
        }
        data.feedback.animation.reset.render(feedback);
      };

      feedback.addEventListener('animationend', animationEndAction);
    }
  },
  reset: {
    render: (feedback) => {
      feedback.classList.remove('is-shake');
      feedback.classList.remove('is-pop');
      feedback.classList.remove('is-jello');
      feedback.removeEventListener('animationend', data.feedback.animation.reset.render);
    }
  }
};

data.init = () => {
  const stored = data.load();
  const autoEnable = !stored && window.localStorage.getItem(APP_NAME) === null;
  data.restore(stored);

  const current = state.get.current();
  current.bookmark.edit = false;
  current.group.edit = false;
  current.header.edit = false;

  localWriter = localSnapshotWriter({
    read: () => data.load() || defaultSnapshot(),
    write: writeSnapshot,
    generation: () => data.get(generationKey),
    advanceGeneration: () => {
      const next = Array.from(globalThis.crypto.getRandomValues(new Uint32Array(4))).join("-");
      data.set(generationKey, next);
      return next;
    },
    locks: navigator.locks,
    name: APP_NAME + '.localSnapshotWrite',
    initial: structuredClone(currentSnapshot())
  });

  initCloudSync({
    autoEnable,
    defaults: defaultSnapshot(),
    read: () => data.load() || defaultSnapshot(),
    write: snapshot => data.set(APP_NAME, JSON.stringify(withoutSearchState(snapshot))),
    busy: () => state.get.current().modal || state.get.current().menu || state.get.current().search,
    reload: data.reload.render
  });
};

export { data };
