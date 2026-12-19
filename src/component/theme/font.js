import { state } from '../state/index.js';
import { trimString } from '../../utility/trimString.js';

const sheets = new Map();
const DISPLAY_FONT_WAIT_LIMIT = 2000;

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

async function loadCustomFont(name, weight, style, sample, auxiliaryWeights) {
  const family = JSON.stringify(name);
  // Reuse a face already registered by an earlier request for this variant.
  const descriptor = `${style} ${weight} 16px ${family}`;
  const matchingFace = [...document.fonts].some(face =>
    (face.family === name || face.family === family) &&
    face.style === style && face.weight === String(weight));
  if (matchingFace && document.fonts.check(descriptor, sample)) return family;

  // Probe the installed family without registering a regular face that could
  // mask the platform's own bold and italic variants.
  const regularName = JSON.stringify(`${name} Regular`);
  const local = new FontFace(family, `local(${family}), local(${regularName})`);
  if (await local.load().catch(() => null)) return family;

  const stylesheetReady = await loadStylesheet(name, weight, style).then(() => true, () => false);
  if (!stylesheetReady) {
    // A CSS family can resolve on the platform even when local() cannot find
    // that name as an individual face. Preserve it if Google has no stylesheet.
    if (weight === 400 && style === 'normal') return family;
    const regularReady = await loadStylesheet(name, 400, 'normal').then(() => true, () => false);
    if (!regularReady) return family;
  }

  const faces = await document.fonts.load(descriptor, sample);
  if (!faces.length) return '';

  for (const auxiliaryWeight of auxiliaryWeights) {
    if (auxiliaryWeight !== weight) loadStylesheet(name, auxiliaryWeight, style).catch(() => {});
  }
  return family;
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
    const display = type === 'display';
    const bundled = name.toLowerCase() === defaultName.toLowerCase() &&
      (display || (weight === 400 && style === 'normal'));
    const custom = name && !bundled;
    let fallbackStack = display ? 'sans-serif' : `${defaultFamily}, sans-serif`;
    const fallback = display && document.fonts.load(`400 16px ${defaultFamily}`).then(() => {
      fallbackStack = `${defaultFamily}, sans-serif`;
    }, () => {});

    if (display && (custom || !document.fonts.check(`400 16px ${defaultFamily}`))) {
      html.classList.add('is-display-font-loading');
    }

    // The header is constructed synchronously after theme initialization.
    await Promise.resolve();
    const sample = display
      ? [...document.querySelectorAll('.header .date, .header .clock')]
        .map(element => element.textContent).join(' ') + ' 0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
      : undefined;
    const selected = custom ? loadCustomFont(name, weight, style, sample, display ? [] : [600, 700])
      .catch(() => '') : '';
    const ready = Promise.all([selected, fallback]).then(([family]) => family);
    let deadline;
    const family = display ? await Promise.race([
      ready,
      new Promise(resolve => {
        // Cap the wait on an unresponsive request and keep this fallback until
        // the next explicit font change or navigation.
        deadline = setTimeout(() => resolve(''), DISPLAY_FONT_WAIT_LIMIT);
      })
    ]) : await ready;
    clearTimeout(deadline);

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
