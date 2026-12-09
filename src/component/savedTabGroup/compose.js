import { bookmark } from '../bookmark';
import { Button } from '../button';
import { message } from '../message';
import { Modal } from '../modal';
import { canOpenChromeSplit, canOpenChromeTabs } from '../groupArea/chromeGroup.mjs';
import { composeTabGroup, openSavedTabGroup } from './model.mjs';
import './compose.css';

function button(parent, key, func, { disabled = false, iconName = false } = {}) {
  const text = message.get(key);
  const control = new Button({
    text,
    srOnly: Boolean(iconName),
    title: iconName ? text : false,
    iconName,
    style: ['line'],
    classList: iconName ? ['compose-tab-move'] : [],
    func
  }).button;
  control.disabled = disabled;
  parent.append(control);
  return control;
}

export function createTabGroupEditor(browser, initial) {
  const content = document.createElement('div');
  const rows = document.createElement('div');
  const units = initial ? initial.units.map(unit => unit.map(tab => tab.url)) : [['']];
  const splitSupported = Boolean(initial) || canOpenChromeSplit(browser);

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

  function render(focusIndex) {
    rows.replaceChildren();
    units.forEach((unit, index) => {
      const row = document.createElement('fieldset');
      const legend = document.createElement('legend');
      legend.textContent = String(index + 1);
      row.append(legend);
      const fields = unit.map((url, side) => input(row, unit.length === 1 ? 'composeTabUrl'
        : side === 0 ? 'composeTabLeft' : 'composeTabRight', url, value => { unit[side] = value; }, 'url'));

      function move(offset) {
        units.splice(index, 1);
        units.splice(index + offset, 0, unit);
        render(index + offset);
      }

      const actions = document.createElement('div');
      actions.className = 'compose-tab-actions';
      button(actions, 'composeTabUp', () => move(-1), { iconName: 'arrowUpward', disabled: index === 0 });
      button(actions, 'composeTabDown', () => move(1), { iconName: 'arrowDownward', disabled: index === units.length - 1 });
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
          }, { disabled: units[index + 1]?.length !== 1 });
        }
      }
      row.append(actions);
      rows.append(row);
      if (focusIndex === index) fields[0].focus();
    });
  }

  function addTab(index) {
    units.splice(index, 0, ['']);
    render(index);
  }

  let title = initial?.title ?? '';
  input(content, 'composeTabTitle', title, value => { title = value; });
  const topActions = document.createElement('div');
  button(topActions, 'composeTabAddTop', () => addTab(0));
  content.append(topActions, rows);
  button(content, 'composeTabAdd', () => addTab(units.length));
  render();
  return { content, snapshot: () => composeTabGroup(title, units) };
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
