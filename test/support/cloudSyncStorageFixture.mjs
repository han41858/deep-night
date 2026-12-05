import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { diff } from '../../src/component/cloudSync/model.mjs';

const template = JSON.parse(readFileSync(new URL('../../asset/screenshot/screenshot-003.json', import.meta.url)));
const words = ['Reference', 'Notebook', 'Weekly', 'Design', 'Research', 'Guide', 'Archive', 'Article'];

export const version = '7.6.0';

export function deviceId(number) {
  return '00000000-0000-4000-8000-' + String(number).padStart(12, '0');
}

function token(seed) {
  return createHash('sha256').update(seed).digest('base64url');
}

export function bookmarks(count, { dense = false, seed = 'original' } = {}) {
  const groups = Array.from({ length: 8 }, (_, index) => {
    const group = structuredClone(template.bookmark[0]);
    delete group.collapse;
    group.name.text = 'Group ' + (index + 1);
    group.items = [];
    return group;
  });

  for (let index = 0; index < count; index++) {
    const prototype = template.bookmark[0].items[index % template.bookmark[0].items.length];
    const bookmark = structuredClone(prototype);
    const id = seed + ':' + index;
    bookmark.timestamp = 1700000000000 + index;
    bookmark.url = 'https://example.com/' + token(id).slice(0, 20);
    bookmark.display.name.text = words[index % words.length] + ' ' + token(id + ':title').slice(0, 12);
    if (dense) {
      bookmark.url += '?' + Array.from({ length: 4 }, (_, part) => token(id + ':url:' + part)).join('&');
      bookmark.display.name.text += ' ' + token(id + ':subtitle');
    }
    groups[index % groups.length].items.push(bookmark);
  }
  return groups;
}

export function editBookmarks(previous, device, bulk = false) {
  const next = structuredClone(previous);
  if (bulk) {
    for (const group of next) {
      for (const item of group.items) {
        const seed = device + ':' + item.timestamp;
        item.url = 'https://archive.example.com/' + token(seed + ':url') + '/' + token(seed + ':path');
        item.display.name.text = 'Revised ' + token(seed + ':title');
      }
      group.items.reverse();
    }
  } else {
    const [first, second] = next;
    first.items[0].display.name.text = 'Edited ' + device + ' 한글';
    const moved = first.items.splice(1, 1)[0];
    second.items.push(moved);
    next[2].items.pop();
    const extra = structuredClone(moved);
    extra.timestamp = 1800000000000 + device;
    extra.url = 'https://example.net/added/' + device;
    next[3].items.unshift(extra);
    next[4].items.reverse();
  }
  return next;
}

export function bookmarkRecord(previous, current, clock = 1, seen = {}) {
  const fields = Object.fromEntries(diff({ bookmark: previous }, { bookmark: current })
    .map(([path, change]) => [path, { ...change, clock, seen }]));
  return { clock, fields };
}
