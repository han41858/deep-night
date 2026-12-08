const maximumUnits = 4;

export function faviconPreview(bookmark) {
  const units = bookmark.savedTabGroup?.units ?? [[{ url: bookmark.url }]];
  const visibleCount = units.length > maximumUnits ? maximumUnits - 1 : maximumUnits;
  const visible = units.slice(0, visibleCount);

  return { units: visible, hidden: units.length - visible.length };
}

export function faviconUrl(value, runtime = globalThis.chrome?.runtime) {
  if (!runtime?.id || typeof runtime.getURL !== 'function') return '';

  let page;
  try {
    page = new URL(value);
  } catch {
    return '';
  }
  if (!['http:', 'https:'].includes(page.protocol)) return '';
  page.username = '';
  page.password = '';
  page.hash = '';

  const icon = new URL(runtime.getURL('/_favicon/'));
  icon.searchParams.set('pageUrl', page.href);
  icon.searchParams.set('size', '32');
  return icon.href;
}

export function renderFavicons(bookmark, footer = false) {
  const fallback = 'icon/favicon.svg';
  const { units, hidden } = faviconPreview(bookmark);
  const preview = document.createElement('span');
  preview.className = 'bookmark-favicons';
  preview.classList.toggle('bookmark-favicons-footer', footer);
  preview.classList.toggle('bookmark-favicons-grid', !footer && units.length > 1);
  preview.setAttribute('aria-hidden', 'true');

  for (const unit of units) {
    const cell = document.createElement('span');
    cell.className = 'bookmark-favicon-unit';
    cell.classList.toggle('bookmark-favicon-split', unit.length === 2);
    for (const { url } of unit) {
      const image = document.createElement('img');
      image.alt = '';
      image.draggable = false;
      image.decoding = 'async';
      image.addEventListener('error', () => { image.src = fallback; }, { once: true });
      image.src = faviconUrl(url) || fallback;
      cell.append(image);
    }
    preview.append(cell);
  }

  if (hidden) {
    const more = document.createElement('span');
    more.className = 'bookmark-favicon-more';
    more.textContent = '+' + hidden;
    preview.append(more);
  }
  return preview;
}
