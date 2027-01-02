import assert from 'node:assert/strict';
import test from 'node:test';
import { setUserText } from '../src/utility/setUserText.mjs';

test('names and headings write the exact supplied string to the text DOM API', () => {
  const element = {
    set innerHTML(_) { assert.fail('A user string must never be parsed as HTML'); }
  };
  for (const name of ['Group', '  그룹 이름 & 특수문자 : |  ', '<strong>표시할 문자</strong>']) {
    setUserText(element, name);
    assert.equal(element.textContent, name);
  }
});
