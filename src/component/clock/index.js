import { state } from '../state';

import { node } from '../../utility/node';
import { wordNumber } from '../../utility/wordNumber';
import { trimString } from '../../utility/trimString';
import { isValidString } from '../../utility/isValidString';
import { renderParts } from '../date/renderParts.mjs';

import moment from 'moment';

import './index.css';

export const Clock = function (live = true) {

  const element = node('div|class:clock');

  this.string = {};

  this.string.hour = () => {

    let value;

    switch (state.get.current().header.clock.hour.display) {

      case 'word':

        value = this.now.hours();

        if (!state.get.current().header.clock.hour24.show && this.now.hours() > 12) {
          value = value - 12;
        }

        if (!state.get.current().header.clock.hour24.show && this.now.hours() == 0) {
          value = 12;
        }

        value = wordNumber(value);

        if (state.get.current().header.clock.hour24.show && this.now.hours() > 0 && this.now.hours() < 10) {
          value = 'Zero ' + value;
        }

        break;

      case 'number':

        value = this.now.hours();

        if (!state.get.current().header.clock.hour24.show && this.now.hours() > 12) {
          value = value - 12;
        }

        if (!state.get.current().header.clock.hour24.show && this.now.hours() == 0) {
          value = 12;
        }

        if (state.get.current().header.clock.hour24.show && this.now.hours() < 10) {
          value = '0' + value;
        }

        break;

    }

    return value;

  };

  this.string.minute = () => {

    let value;

    switch (state.get.current().header.clock.minute.display) {

      case 'word':

        value = wordNumber(this.now.minutes());

        if (this.now.minutes() > 0 && this.now.minutes() < 10) {
          value = 'Zero ' + value;
        }

        break;

      case 'number':

        value = this.now.minutes();

        if (this.now.minutes() < 10) {
          value = '0' + value;
        }

        break;

    }

    return value;

  };

  this.string.second = () => {

    let value;

    switch (state.get.current().header.clock.second.display) {

      case 'word':

        value = wordNumber(this.now.seconds());

        if (this.now.seconds() > 0 && this.now.seconds() < 10) {
          value = 'Zero ' + value;
        }

        break;

      case 'number':

        value = this.now.seconds();

        if (this.now.seconds() < 10) {
          value = '0' + value;
        }

        break;

    }

    return value;

  };

  this.string.meridiem = () => {

    return this.now.format('A');

  };

  this.update = () => {
    this.now = moment();
    const settings = state.get.current().header.clock;
    const separator = isValidString(settings.separator.text) ? trimString(settings.separator.text) : ':';
    const parts = [];

    for (const name of ['hour', 'minute', 'second']) {
      if (!settings[name].show) continue;
      if (settings.separator.show && parts.length) parts.push(['clock-item clock-separator', separator]);
      parts.push([`clock-item clock-${name}`, String(this.string[name]())]);
    }
    if (!settings.hour24.show && settings.meridiem.show) {
      parts.push(['clock-item clock-meridiem', this.string.meridiem()]);
    }
    renderParts(element, parts);
  };

  this.update();
  const timer = live ? window.setInterval(this.update, 1000) : null;
  this.dispose = () => window.clearInterval(timer);
  this.clock = () => element;

};
