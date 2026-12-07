import { component } from './component';
import { message } from './component/message';

import { APP_NAME } from './constant';

console.log(APP_NAME + ' version:', component.version.number, component.version.name);

component.data.init();
document.documentElement.lang = message.language.code().replace('_', '-');

component.theme.init();

component.layout.init();

component.toolbar.init();

component.header.init();

component.group.init();

component.bookmark.init();

component.groupAndBookmark.init();

component.pageLock.init();

component.keyboard.init();

// component.menu.open();
