import { bookmark } from '../bookmark';
import { cloudSync } from '../cloudSync';
import { group } from '../group';
import { header } from '../header';
import { state } from '../state';
import { toolbar } from '../toolbar';

import { MenuFrame } from '../menuFrame';

const menu = {};

menu.navData = [
  // { name: 'debug', active: true, overscroll: true, sub: ['showcase', 'bookmark'] },
  { name: 'theme', active: true, overscroll: true, sub: ['preset', 'saved', 'style', 'color', 'accent', 'font', 'radius', 'shadow', 'shade', 'opacity', 'background', 'layout', 'header', 'bookmark'] },
  { name: 'layout', active: false, overscroll: true, sub: ['scaling', 'area', 'padding', 'gutter', 'alignment', 'page'] },
  { name: 'header', active: false, overscroll: true, sub: ['alignment', 'greeting', 'transitional', 'clock', 'date', 'search'] },
  { name: 'bookmark', active: false, overscroll: true, sub: ['general', 'style', 'orientation', 'sort'] },
  { name: 'group', active: false, overscroll: true, sub: ['alignment', 'name', 'collapse', 'toolbar'] },
  { name: 'toolbar', active: false, overscroll: true, sub: ['size', 'location', 'position', 'controls'] },
  { name: 'data', active: false, overscroll: true, sub: ['restore', 'backup', 'clear'] },
  { name: 'language', active: false, overscroll: false },
  { name: 'app', active: false, overscroll: false }
];

menu.mod = {};

menu.element = {
  frame: null
};

menu.open = (name, section) => {

  bookmark.edit.close();
  group.edit.close();
  header.edit.close();

  if (toolbar.current) {
    toolbar.current.update.edit();
  }

  const dataNav = menu.navData.find(item => item.name === 'data');
  if (cloudSync && !dataNav.sub.includes('sync')) dataNav.sub.unshift('sync');

  menu.element.frame = new MenuFrame({
    navData: menu.navData
  });

  if (name) {

    menu.element.frame.menuNav.state.toggle(name);

  }

  menu.element.frame.open();

  if (section) {
    const content = menu.element.frame.element.content;
    const target = content.querySelector('#menu-content-item-' + CSS.escape(section));
    if (target) {
      content.scrollTop += target.getBoundingClientRect().top - content.getBoundingClientRect().top - content.clientTop;
      const heading = target.querySelector('h1');
      if (heading) {
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
      }
    }
  }

};

menu.close = () => {

  if (menu.element.frame) {
    menu.element.frame.close();
  }

};

menu.toggle = () => {

  if (state.get.current().menu) {
    menu.close();
  } else {
    menu.open();
  }

};

export { menu };
