import { state } from '../state';
import { isDateSeparator, localeDateParts } from './locale.mjs';

import { node } from '../../utility/node';
import { ordinalWord } from '../../utility/ordinalWord';
import { wordNumber } from '../../utility/wordNumber';
import { trimString } from '../../utility/trimString';
import { isValidString } from '../../utility/isValidString';
import { renderParts } from './renderParts.mjs';

import moment from 'moment';

import './index.css';

export const Date = function (live = true) {

  const element = node('div|class:date');

  this.string = {};

  this.string.day = () => {

    let value;

    switch (state.get.current().header.date.day.display) {

      case 'word':

        value = this.now.format('dddd');

        if (state.get.current().header.date.day.length == 'short') {
          value = value.substring(0, 3);
        }

        break;

      case 'number':

        value = this.now.day();

        if (state.get.current().header.date.day.weekStart == 'monday') {
          if (value == 0) {
            value = 7;
          }
        } else if (state.get.current().header.date.day.weekStart == 'sunday') {
          value = value + 1;
        }

        break;

    }

    return value;

  };

  this.string.dateOfMonth = () => {

    let value;

    switch (state.get.current().header.date.date.display) {

      case 'word':

        if (state.get.current().header.date.date.ordinal) {
          value = ordinalWord(wordNumber(this.now.date()));
        } else {
          value = wordNumber(this.now.date());
        }

        break;

      case 'number':

        if (state.get.current().header.date.date.ordinal) {
          value = this.now.format('Do');
        } else {
          value = this.now.format('D');
        }

        break;

    }

    return value;

  };

  this.string.month = () => {

    let value;

    switch (state.get.current().header.date.month.display) {

      case 'word':

        value = this.now.format('MMMM');
        if (state.get.current().header.date.month.length == 'short') {
          value = value.substring(0, 3);
        }

        break;

      case 'number':

        if (state.get.current().header.date.month.ordinal) {
          value = this.now.format('Mo');
        } else {
          value = this.now.format('M');
        }

        break;

    }

    return value;

  };

  this.string.year = () => {

    let value;

    switch (state.get.current().header.date.year.display) {

      case 'word':

        value = wordNumber(this.now.format('YYYY'));

        break;

      case 'number':

        value = this.now.format('YYYY');

        break;

    }

    return value;

  };

  let localeLine;

  this.update = () => {
    this.now = moment();
    const { date: settings, clock } = state.get.current().header;

    if (settings.localization.mode === 'locale') {
      const parts = localeDateParts(this.now.toDate(), settings, undefined, clock).map(part =>
        [isDateSeparator(part) ? 'date-locale-literal' : '', part.value]);
      if (!localeLine) {
        localeLine = document.createElement('span');
        localeLine.className = 'date-locale';
        localeLine.dir = 'auto';
      }
      renderParts(localeLine, parts);
      if (parts.length && localeLine.parentNode !== element) element.replaceChildren(localeLine);
      if (!parts.length && element.hasChildNodes()) element.replaceChildren();
      return;
    }

    const dateAndMonth = settings.format === 'month-date'
      ? [['month', 'month', settings.month.show], ['date', 'dateOfMonth', settings.date.show]]
      : [['date', 'dateOfMonth', settings.date.show], ['month', 'month', settings.month.show]];
    const fields = [['day', 'day', settings.day.show], ...dateAndMonth, ['year', 'year', settings.year.show]];
    const separator = isValidString(settings.separator.text) ? trimString(settings.separator.text) : '/';
    const parts = [];
    for (const [name, method, show] of fields) {
      if (!show) continue;
      if (settings.separator.show && parts.length) parts.push(['date-item date-separator', separator]);
      parts.push([`date-item date-${name}`, String(this.string[method]())]);
    }
    renderParts(element, parts);
  };

  this.update();
  const timer = live ? window.setInterval(this.update, 1000) : null;
  this.dispose = () => window.clearInterval(timer);
  this.date = () => element;

};
