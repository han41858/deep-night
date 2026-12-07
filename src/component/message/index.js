import { state } from '../state';
import en_GB from '../../locale/en_GB/messages.json';
import ko from '../../locale/ko/messages.json';

const packs = { en_GB, ko };

export const message = {
  language: {
    code: () => {
      const preference = state.get.current().language;
      if (Object.hasOwn(packs, preference)) return preference;

      const systemLanguage = globalThis.chrome?.i18n?.getUILanguage?.()
        || globalThis.browser?.i18n?.getUILanguage?.()
        || globalThis.navigator?.language;
      return /^ko(?:[-_]|$)/i.test(systemLanguage || '') ? 'ko' : 'en_GB';
    }
  },
  get: (stringId, language = message.language.code()) => {
    const pack = packs[language] ?? en_GB;
    const text = pack[stringId]?.message ?? en_GB[stringId]?.message;
    return text?.replaceAll('{appName}', en_GB.appName.message);
  }
};
