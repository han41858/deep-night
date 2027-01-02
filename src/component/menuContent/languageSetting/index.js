import { message } from '../../message';
import { state } from '../../state';
import { data } from '../../data';
import { Control_select } from '../../control/select';

const languages = ['system', 'en_GB', 'ko'];

export const languageSetting = {
  language: (parent) => {
    const current = state.get.current();
    const selected = Math.max(0, languages.indexOf(current.language));
    const control = new Control_select({
      object: false,
      id: 'language-selected',
      labelText: message.get('menuContentLanguageSelect'),
      option: [message.get('menuContentLanguageSystem'), 'English (UK)', '한국어'],
      selected,
      action: () => {
        current.language = languages[control.selected()];
        data.save().then(saved => {
          if (saved) data.reload.render();
        });
      }
    });

    parent.appendChild(control.wrap());
  }
};
