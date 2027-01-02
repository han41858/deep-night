export function resolveDateLocale(selection, system = globalThis.navigator?.languages) {
  if (typeof selection === 'string' && selection.trim()) {
    try {
      if (Intl.DateTimeFormat.supportedLocalesOf(selection.trim()).length) return selection.trim();
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
  }
  return system?.length ? system : globalThis.navigator?.language;
}

let previousKey;
let formatter;

export function isDateSeparator(part) {
  return part.type === 'literal' && /^[\p{P}\s]+$/u.test(part.value);
}

export function showDate(settings) {
  return settings.year.show || settings.month.show || settings.date.show || settings.day.show;
}

export function showTime(settings) {
  return settings.hour.show || settings.minute.show || settings.second.show;
}

export function localeDateParts(date, settings, system, clock) {
  const options = { calendar: 'gregory' };
  if (settings.year.show) options.year = 'numeric';
  if (settings.month.show) options.month = settings.month.display === 'word' ? settings.month.length : 'numeric';
  if (settings.date.show) options.day = 'numeric';
  if (settings.day.show) options.weekday = settings.day.length === 'short' ? 'short' : 'long';
  const withDate = showDate(settings);
  const withTime = clock && showTime(clock);
  if (!withDate && !withTime) return [];

  const style = settings.localization.style;
  const styled = ['short', 'medium', 'long'].includes(style);
  const format = styled ? { calendar: options.calendar } : options;
  if (styled && withDate) format.dateStyle = style;
  if (styled && withTime) format.timeStyle = clock.second.show ? 'medium' : 'short';
  if (!styled && withTime) {
    if (clock.hour.show) format.hour = 'numeric';
    if (clock.minute.show) format.minute = 'numeric';
    if (clock.second.show) format.second = 'numeric';
  }

  const locale = resolveDateLocale(settings.localization.locale, system);
  const key = JSON.stringify([locale, format, date.getTimezoneOffset()]);
  if (key !== previousKey) {
    formatter = new Intl.DateTimeFormat(locale, format);
    previousKey = key;
  }
  const parts = formatter.formatToParts(date);
  const numbers = !styled && settings.day.show && settings.day.display === 'number'
    ? new Intl.NumberFormat(locale, { useGrouping: false })
    : null;
  return parts.flatMap((part, index) => {
    if (part.type === 'weekday' && numbers) {
      const day = date.getDay();
      const weekday = settings.day.weekStart === 'sunday' ? day + 1 : day || 7;
      return [{ ...part, value: numbers.format(weekday) }];
    }
    if (!styled && !withTime && !settings.separator.show && isDateSeparator(part)) {
      return index > 0 && index < parts.length - 1 ? [{ ...part, value: ' ' }] : [];
    }
    return [part];
  });
}
