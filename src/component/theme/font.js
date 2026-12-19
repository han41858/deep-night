import { state } from '../state';
import { trimString } from '../../utility/trimString';

const sheets = new Map();

function loadStylesheet(name, weight, style) {
  const variant = style === 'italic' ? `ital,wght@1,${weight}` : `wght@${weight}`;
  const family = `${name}:${variant}`;
  if (!sheets.has(family)) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    const params = new URLSearchParams({ family, display: 'swap' });
    link.href = `https://fonts.googleapis.com/css2?${params}`;
    sheets.set(family, new Promise((resolve, reject) => {
      link.onload = resolve;
      link.onerror = () => {
        sheets.delete(family);
        link.remove();
        reject(new Error('Font stylesheet unavailable'));
      };
      document.head.appendChild(link);
    }));
  }
  return sheets.get(family);
}

async function loadCustomFont(name, weight, style, sample) {
  const family = JSON.stringify(name);
  // Reuse a face already registered by an earlier request for this variant.
  const descriptor = `${style} ${weight} 16px ${family}`;
  const matchingFace = [...document.fonts].some(face =>
    (face.family === name || face.family === family) &&
    face.style === style && face.weight === String(weight));
  if (matchingFace && document.fonts.check(descriptor, sample)) return family;

  // An installed regular face can be used before making a network request.
  if (style === 'normal' && weight === 400) {
    const local = new FontFace(family, `local(${family})`);
    const installed = await local.load().catch(() => null);
    if (installed) {
      document.fonts.add(installed);
      return family;
    }
  }

  try {
    await loadStylesheet(name, weight, style);
  } catch (error) {
    // Some families have only a regular face. Keep the browser's synthetic styling.
    if (weight === 400 && style === 'normal') throw error;
    await loadStylesheet(name, 400, 'normal');
  }

  const faces = await document.fonts.load(descriptor, sample);
  return faces.length ? family : '';
}

export function themeFont(type, defaultName) {
  let timer;
  let revision = 0;
  const defaultFamily = JSON.stringify(defaultName);
  const variable = `--theme-font-${type}-name`;

  const load = async () => {
    clearTimeout(timer);
    const request = ++revision;
    const html = document.documentElement;
    const { name: rawName, weight, style } = state.get.current().theme.font[type];
    const name = typeof rawName === 'string' ? trimString(rawName) : '';
    const bundled = name.toLowerCase() === defaultName.toLowerCase() && weight === 400 && style === 'normal';
    const custom = name && !bundled;
    const display = type === 'display';
    const fallback = display
      ? document.fonts.load(`400 16px ${defaultFamily}`).then(() => `${defaultFamily}, sans-serif`, () => 'sans-serif')
      : `${defaultFamily}, sans-serif`;

    if (display && (custom || !document.fonts.check(`400 16px ${defaultFamily}`))) {
      html.classList.add('is-display-font-loading');
    }

    // The header is constructed synchronously after theme initialization.
    await Promise.resolve();
    const sample = display
      ? [...document.querySelectorAll('.header .date, .header .clock')]
        .map(element => element.textContent).join(' ') + ' 0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
      : undefined;
    const family = custom ? await loadCustomFont(name, weight, style, sample).catch(() => '') : '';
    const fallbackStack = await fallback;

    if (request !== revision) return;
    html.style.setProperty(variable, family ? `${family}, ${fallbackStack}` : fallbackStack);
    if (display) html.classList.remove('is-display-font-loading');
  };

  return {
    load,
    delay: () => {
      clearTimeout(timer);
      timer = setTimeout(load, 600);
    }
  };
}
