import { collectSearchResults, destroySortables } from '../search/results.mjs';
import { state } from '../state';
import { bookmark } from '../bookmark';
import { group } from '../group';

const groupAndBookmark = {};

groupAndBookmark.render = (searchResults) => {
  const searching = state.get.current().search;
  const results = searching ? searchResults ?? collectSearchResults(bookmark.all) : null;
  destroySortables(bookmark.sort.sortable);
  bookmark.item.clear();
  group.item.clear();
  group.item.render(results);
  bookmark.item.render(results);

  if (searching) {
    group.sort.sortable?.option('disabled', true);
  } else {
    group.sort.bind();
    bookmark.sort.bind();
  }
};

groupAndBookmark.init = () => {
  groupAndBookmark.render();
};

export { groupAndBookmark };
