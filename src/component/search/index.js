import { collectSearchResults } from './results.mjs';
import { state } from '../state';
import { bookmark } from '../bookmark';
import { groupAndBookmark } from '../groupAndBookmark';
import { searchEnginePreset } from '../searchEnginePreset';


import { Button } from '../button';
import { Control_text } from '../control/text';

import { node } from '../../utility/node';
import { trimString } from '../../utility/trimString';
import { isValidString } from '../../utility/isValidString';

import './index.css';

export const Search = function () {

  this.element = {
    search: node('div|class:search'),
    form: node('form|class:search-form,action,method:get'),
    submit: node('input|type:submit,value:Search,class:is-hidden'),
    input: new Control_text({
      id: 'header-search-string',
      value: '',
      placeholder: 'Search Bookmarks or',
      labelText: 'Search',
      classList: ['search-input'],
      srOnly: true,
      action: () => {
        this.state();
        this.performSearch();
      }
    }),
    clear: new Button({
      text: 'Clear search',
      srOnly: true,
      iconName: 'cross',
      style: ['link', 'line'],
      title: 'Clear search',
      classList: ['search-clear'],
      func: () => {
        this.element.input.text.value = '';
        this.state();
        this.performSearch();
      }
    })
  };

  this.state = () => {

    if (isValidString(trimString(this.element.input.text.value))) {

      state.get.current().search = true;

    } else {

      state.get.current().search = false;

    }


  };

  this.placeholder = () => {

    let placeholder = '';

    if (state.get.current().bookmark.show) {
      placeholder = 'Find bookmarks or search';
    } else {
      placeholder = 'Search';
    }

    switch (state.get.current().header.search.engine.selected) {

      case 'custom':

        if (isValidString(state.get.current().header.search.engine.custom.name)) {

          placeholder = placeholder + ' ' + state.get.current().header.search.engine.custom.name;

        }

        break;

      default:

        placeholder = placeholder + ' ' + searchEnginePreset[state.get.current().header.search.engine.selected].name;

        break;

    }

    this.element.input.text.placeholder = placeholder;

  };

  this.engine = {};

  this.engine.set = () => {

    switch (state.get.current().header.search.engine.selected) {

      case 'custom':

        if (isValidString(state.get.current().header.search.engine.custom.queryName) && isValidString(state.get.current().header.search.engine.custom.url)) {

          this.element.input.text.name = state.get.current().header.search.engine.custom.queryName;

          this.element.form.setAttribute('action', state.get.current().header.search.engine.custom.url);

        } else {

          this.element.input.text.name = '';

          this.element.form.setAttribute('action', '');

        }

        break;

      default:

        this.element.input.text.name = 'q';

        this.element.form.setAttribute('action', searchEnginePreset[state.get.current().header.search.engine.selected].url);

        break;

    }

    if (state.get.current().header.search.newTab) {
      this.element.form.setAttribute('target', '_blank');
    }

  };

  this.engine.bind = () => {
    this.element.input.addEventListener();
  };

  let wasSearching = false;

  this.performSearch = () => {
    const html = document.querySelector('html');
    const searching = state.get.current().search;
    html.classList.toggle('is-search', searching);
    if (searching) {
      const query = trimString(this.element.input.text.value).toLowerCase();
      const results = collectSearchResults(bookmark.all, item => {
        const url = isValidString(item.url) && item.url.toLowerCase().includes(query);
        const name = item.display.name.text;
        return url || (isValidString(name) && trimString(name).toLowerCase().includes(query));
      });
      if (!wasSearching || results.changed) groupAndBookmark.render(results);
    } else {
      this.clearSearch();
      if (wasSearching) groupAndBookmark.render();
    }
    wasSearching = searching;
  };

  this.clearSearch = () => {

    bookmark.all.forEach((item) => {

      item.items.forEach((item) => {

        delete item.searchMatch;

      });

    });


  };

  this.assemble = () => {

    this.element.input.text.type = 'Search';

    this.element.form.appendChild(this.element.input.text);

    this.element.form.appendChild(this.element.submit);

    this.element.form.appendChild(this.element.clear.button);

    this.element.search.appendChild(this.element.form);

  };

  this.search = () => {

    return this.element.search;

  };

  this.update = {};

  this.update.style = () => {

    const html = document.querySelector('html');

    if (state.get.current().theme.header.search.opacity < 40) {

      html.classList.add('is-header-search-opacity-low');

    } else {

      html.classList.remove('is-header-search-opacity-low');

    }

  };

  this.assemble();

  this.placeholder();

  this.engine.set();

  this.clearSearch();

  this.update.style();

};
