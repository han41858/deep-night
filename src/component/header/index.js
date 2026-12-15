import { data } from '../data';
import { state } from '../state';
import { layout } from '../layout';
import { toolbar } from '../toolbar';

import { Clock } from '../clock';
import { Date } from '../date';
import { showDate, showTime } from '../date/locale.mjs';
import { Search } from '../search';
import { HeaderItem } from '../headerItem';

import { node } from '../../utility/node';
import { clearChildNode } from '../../utility/clearChildNode';
import { applyCSSVar } from '../../utility/applyCSSVar';
import { applyCSSClass } from '../../utility/applyCSSClass';
import { applyCSSState } from '../../utility/applyCSSState';

import Sortable from 'sortablejs';

import './index.css';

const header = {};

function removeLegacyHeaderItems(settings) {
  settings.order = settings.order.filter(item => item !== 'greeting' && item !== 'transitional');
}

header.element = {
  header: node('header|class:header'),
  area: node('div|class:header-area'),
  clock: false,
  date: false,
  search: false,
  border: {
    top: node('div|class:header-border-top'),
    bottom: node('div|class:header-border-bottom')
  }
};

header.item = {};

header.item.mod = {
  move: (origin, destination) => {

    const itemToMove = state.get.current().header.order.splice(origin, 1);

    state.get.current().header.order.splice(destination, 0, itemToMove[0]);

  },
  order: () => {

    removeLegacyHeaderItems(state.get.current().header);
    const headerItems = ['clock', 'date', 'search', 'toolbar'];

    headerItems.reverse().forEach((item) => {

      switch (item) {

        case 'clock':

          if (state.get.current().header.clock.second.show ||
            state.get.current().header.clock.minute.show ||
            state.get.current().header.clock.hour.show) {

            if (!state.get.current().header.order.includes(item)) {

              let position = 0;

              if (state.get.current().header.date.day.show ||
                state.get.current().header.date.date.show ||
                state.get.current().header.date.month.show ||
                state.get.current().header.date.year.show) {

                position = state.get.current().header.order.indexOf('date');

              }

              state.get.current().header.order.splice(position, 0, item);

            }

          } else {

            if (state.get.current().header.order.includes(item)) {
              state.get.current().header.order.splice(state.get.current().header.order.indexOf(item), 1);
            }

          }

          break;

        case 'date':

          if (state.get.current().header.date.day.show ||
            state.get.current().header.date.date.show ||
            state.get.current().header.date.month.show ||
            state.get.current().header.date.year.show) {

            if (!state.get.current().header.order.includes(item)) {

              let position = 0;

              if (state.get.current().header.clock.second.show ||
                state.get.current().header.clock.minute.show ||
                state.get.current().header.clock.hour.show) {

                position = state.get.current().header.order.indexOf('clock') + 1;

              }

              state.get.current().header.order.splice(position, 0, item);

            }

          } else {

            if (state.get.current().header.order.includes(item)) {
              state.get.current().header.order.splice(state.get.current().header.order.indexOf(item), 1);
            }

          }

          break;

        case 'search':

          if (state.get.current().header.search.show) {

            if (!state.get.current().header.order.includes(item)) {

              let position = 0;

              switch (state.get.current().toolbar.location) {

                case 'header':

                  position = state.get.current().header.order.indexOf('toolbar');

                  break;

                default:

                  position = state.get.current().header.order.length;

              }

              state.get.current().header.order.splice(position, 0, item);

            }

          } else {

            if (state.get.current().header.order.includes(item)) {
              state.get.current().header.order.splice(state.get.current().header.order.indexOf(item), 1);
            }

          }

          break;

        case 'toolbar':

          switch (state.get.current().toolbar.location) {

            case 'corner':

              if (state.get.current().header.order.includes(item)) {
                state.get.current().header.order.splice(state.get.current().header.order.indexOf(item), 1);
              }

              break;

            case 'header':

              if (!state.get.current().header.order.includes(item)) {
                state.get.current().header.order.push(item);
              }

              break;

          }

          break;

      }

    });

  }
};

header.item.current = [];

header.item.render = () => {

  const settings = state.get.current().header;
  removeLegacyHeaderItems(settings);
  const localeMode = settings.date.localization.mode === 'locale';
  const combined = localeMode && showDate(settings.date) && showTime(settings.clock);
  const order = combined ? settings.order.filter(item => item !== 'clock') : settings.order;
  header.item.current = [];

  header.element.clock = new Clock();

  header.element.date = new Date();

  header.element.search = new Search();

  order.forEach((item) => {

    switch (item) {

      case 'clock':

        if (state.get.current().header.clock.second.show ||
          state.get.current().header.clock.minute.show ||
          state.get.current().header.clock.hour.show) {

          const headerItem = new HeaderItem({
            name: item,
            child: localeMode ? header.element.date.date() : header.element.clock.clock()
          });

          header.item.current.push(headerItem);

          header.element.header.appendChild(headerItem.item());

        }

        break;

      case 'date':

        if (state.get.current().header.date.day.show || state.get.current().header.date.date.show || state.get.current().header.date.month.show || state.get.current().header.date.year.show) {

          const headerItem = new HeaderItem({
            name: item,
            child: header.element.date.date()
          });

          header.item.current.push(headerItem);

          header.element.header.appendChild(headerItem.item());

        }

        break;

      case 'search':

        if (state.get.current().header.search.show) {

          const headerItem = new HeaderItem({
            name: item,
            child: header.element.search.search()
          });

          header.item.current.push(headerItem);

          header.element.header.appendChild(headerItem.item());

        }

        break;

      case 'toolbar':

        switch (state.get.current().toolbar.location) {

          case 'header': {
            const headerItem = new HeaderItem({
              name: item,
              child: toolbar.current.toolbar()
            });

            header.item.current.push(headerItem);

            header.element.header.appendChild(headerItem.item());

            break;
          }

        }

        break;

    }

  });

  layout.element.header.appendChild(header.element.area);

  Sortable.create(header.element.header, {
    handle: '.header-control-sort',
    ghostClass: 'header-sort-placeholder',
    animation: 500,
    easing: 'cubic-bezier(0.8, 0.8, 0.4, 1.4)',
    onEnd: (event) => {

      // console.log('============ debug sort ============');
      // console.log(event);
      // console.log('item:', 'origin', event.oldIndex, 'destination', event.newIndex);

      if (combined) {
        const visibleOrder = settings.order.filter(item => item !== 'clock');
        const [moved] = visibleOrder.splice(event.oldIndex, 1);
        visibleOrder.splice(event.newIndex, 0, moved);
        settings.order = settings.order.map(item => item === 'clock' ? item : visibleOrder.shift());
      } else {
        header.item.mod.move(event.oldIndex, event.newIndex);
      }

      data.save();

    }
  });

  const html = document.querySelector('html');

  if (state.get.current().header.order.length > 0) {
    html.classList.add('is-header-show');
  } else {
    html.classList.remove('is-header-show');
  }

};

header.item.clear = () => {

  Sortable.get(header.element.header)?.destroy();
  header.element.clock?.dispose?.();
  header.element.date?.dispose?.();
  clearChildNode(header.element.header);

};

header.area = {
  render: () => {

    header.element.area.appendChild(header.element.header);

  }
};

header.edit = {
  open: () => {

    state.get.current().header.edit = true;

    header.edit.render();

  },
  close: () => {

    state.get.current().header.edit = false;

    header.edit.render();

  },
  toggle: () => {

    if (state.get.current().header.edit) {
      header.edit.close();
    } else {
      header.edit.open();
    }

  },
  render: () => {

    applyCSSState('header.edit');

    if (header.item.current.length > 0) {
      header.item.current.forEach((item) => {

        if (state.get.current().header.edit) {
          item.control.enable();
        } else {
          item.control.disable();
        }

      });
    }

  }
};

header.init = () => {
  state.get.current().search = false;
  header.item.mod.order();
  header.area.render();
  header.edit.render();
  header.item.render();
  applyCSSVar([
    'header.clock.size',
    'header.date.size',
    'header.search.size',
    'header.search.width.size'
  ]);
  applyCSSClass([
    'header.item.justify',
    'header.search.width.by',
    'header.search.text.justify'
  ]);
  applyCSSState([
    'header.clock.newLine',
    'header.date.newLine',
    'header.search.newLine'
  ]);
};

export { header };
