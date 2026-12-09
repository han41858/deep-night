import { bookmark } from '../bookmark';
import { Button } from '../button';
import { message } from '../message';
import { Modal } from '../modal';
import { canOpenChromeSplit, canOpenChromeTabs } from '../groupArea/chromeGroup.mjs';
import { composeTabGroup, composeTabGroupPreview, openSavedTabGroup } from './model.mjs';
import './compose.css';

function button(parent, key, func, disabled = false) {
  const control = new Button({ text: message.get(key), style: ['line'], func }).button;
  control.disabled = disabled;
  parent.append(control);
  return control;
}

export function createTabGroupEditor(browser, initial) {
  const content = document.createElement('div');
  const rows = document.createElement('div');
  const units = initial ? initial.units.map(unit => unit.map(tab => tab.url)) : [['']];
  const splitSupported = Boolean(initial) || canOpenChromeSplit(browser);
  let title = initial?.title ?? '';
  let onChange;
  let draggedIndex;

  function notifyChange() {
    if (onChange) onChange(composeTabGroupPreview(title, units));
  }

  function input(parent, key, value, update, inputMode = 'text') {
    const label = document.createElement('label');
    const field = document.createElement('input');
    label.textContent = message.get(key) + ' ';
    field.type = 'text';
    field.inputMode = inputMode;
    field.tabIndex = 1;
    field.value = value;
    field.addEventListener('input', () => update(field.value));
    field.addEventListener('keydown', event => {
      if (event.key === 'Enter') event.preventDefault();
    });
    label.append(field);
    parent.append(label);
    return field;
  }

  function move(from, to) {
    if (from === undefined || from === to || to < 0 || to >= units.length) return;
    const [unit] = units.splice(from, 1);
    units.splice(to, 0, unit);
    render(to, true);
  }

  function render(focusIndex, focusHandle = false) {
    rows.replaceChildren();
    units.forEach((unit, index) => {
      const row = document.createElement('fieldset');
      const legend = document.createElement('legend');
      legend.className = 'compose-tab-heading';

      const handle = document.createElement('button');
      handle.type = 'button';
      handle.className = 'compose-tab-drag-handle';
      handle.textContent = '⠿';
      handle.draggable = units.length > 1;
      handle.disabled = units.length < 2;
      handle.setAttribute('aria-label', `${message.get('composeTabReorder')} ${index + 1}`);
      handle.setAttribute('aria-description', message.get('composeTabReorderInstructions'));
      handle.addEventListener('keydown', event => {
        const offset = { ArrowUp: -1, ArrowDown: 1 }[event.key];
        if (offset !== -1 && offset !== 1) return;
        event.preventDefault();
        move(index, index + offset);
      });
      handle.addEventListener('dragstart', event => {
        draggedIndex = index;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('application/x-deepnight-tab-row', String(index));
      });
      // The row may be detached after a successful drop, so reset at the source too.
      handle.addEventListener('dragend', () => { draggedIndex = undefined; });

      row.addEventListener('dragover', event => {
        if (draggedIndex === undefined) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
      });
      row.addEventListener('drop', event => {
        if (draggedIndex === undefined) return;
        event.preventDefault();
        const from = draggedIndex;
        draggedIndex = undefined;
        move(from, index);
      });

      legend.append(handle, String(index + 1));
      row.append(legend);
      const fields = unit.map((url, side) => input(row, unit.length === 1 ? 'composeTabUrl'
        : side === 0 ? 'composeTabLeft' : 'composeTabRight', url, value => {
        unit[side] = value;
        notifyChange();
      }, 'url'));

      const actions = document.createElement('div');
      actions.className = 'compose-tab-actions';
      if (unit.length === 2) {
        button(actions, 'composeTabRemoveLeft', () => { unit.shift(); render(index); });
        button(actions, 'composeTabRemoveRight', () => { unit.pop(); render(index); });
        button(actions, 'composeTabSwap', () => { unit.reverse(); render(index); });
        button(actions, 'composeTabUnpair', () => {
          units.splice(index, 1, [unit[0]], [unit[1]]);
          render(index);
        });
      } else {
        button(actions, 'composeTabRemove', () => {
          units.splice(index, 1);
          render(Math.min(index, units.length - 1));
        });
        if (splitSupported) {
          button(actions, 'composeTabPair', () => {
            const [next] = units.splice(index + 1, 1);
            unit.push(next[0]);
            render(index);
          }, units[index + 1]?.length !== 1);
        }
      }
      row.append(actions);
      rows.append(row);
      if (focusIndex === index) (focusHandle ? handle : fields[0]).focus();
    });
    notifyChange();
  }

  input(content, 'composeTabTitle', title, value => { title = value; });
  content.append(rows);
  button(content, 'composeTabAdd', () => {
    units.push(['']);
    render(units.length - 1);
  }).classList.add('compose-tab-add');
  render();
  return {
    content,
    snapshot: () => composeTabGroup(title, units),
    onChange: listener => {
      onChange = listener;
    }
  };
}

export function composeSavedTabGroup(browser) {
  const editor = createTabGroupEditor(browser);
  const { content } = editor;
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  content.append(status);
  let saving = false;
  const modal = new Modal({
    heading: message.get('composeTabHeading'), content, successText: false,
    cancelText: message.get('bookmarkAddCancelText'), maxHeight: true,
    openAction: () => {
      button(modal.element.control, 'composeTabSave', () => { void save(false); });
      if (canOpenChromeTabs(browser)) {
        button(modal.element.control, 'composeTabSaveOpen', () => { void save(true); });
      }
    }
  });

  async function save(open) {
    if (saving) return;
    const snapshot = editor.snapshot();
    if (!snapshot) {
      status.textContent = message.get('composeTabInvalid');
      return;
    }
    saving = true;
    try {
      bookmark.add.saveTabGroup(snapshot);
    } catch {
      status.textContent = message.get('composeTabSaveError');
      saving = false;
      return;
    }
    modal.close();
    if (open) {
      try {
        await openSavedTabGroup(browser, snapshot);
      } catch {
        new Modal({
          heading: message.get('savedTabGroupOpen'),
          content: Object.assign(document.createElement('p'), { textContent: message.get('savedTabGroupOpenError') }),
          cancelText: false, width: 'small'
        }).open();
      }
    }
  }

  modal.open();
}
