import { message } from '../message';
import { menu } from '../menu';
import { bookmark } from '../bookmark';
import { group } from '../group';

import { Button } from '../button';

import { node } from '../../utility/node';

import './index.css';

export const BookmarkEmpty = function () {

  this.element = {
    empty: node('div|class:bookmark-empty'),
    control: node('div|class:bookmark-empty-control'),
    headline: node('p|class:bookmark-empty-headline small muted')
  };

  this.element.headline.textContent = message.get('bookmarkEmptyHeadline');

  this.control = {};

  this.control.button = {
    bookmark: new Button({
      text: message.get('bookmarkAddHeading'),
      iconName: 'addBookmark',
      size: 'small',
      func: () => {
        bookmark.add.render();
      }
    }),
    group: new Button({
      text: message.get('groupAddHeading'),
      iconName: 'addGroup',
      size: 'small',
      func: () => {
        group.add.render();
      }
    }),
    restore: new Button({
      text: message.get('menuNavDataSubNavRestore'),
      iconName: 'undo',
      size: 'small',
      func: () => {
        menu.open('data', 'restore');
      }
    })
  };

  this.assemble = () => {

    this.element.empty.appendChild(this.element.headline);

    this.element.control.appendChild(this.control.button.group.button);

    this.element.control.appendChild(this.control.button.bookmark.button);

    this.element.control.appendChild(this.control.button.restore.button);

    this.element.empty.appendChild(this.element.control);

  };

  this.empty = () => {
    return this.element.empty;
  };

  this.assemble();

};
