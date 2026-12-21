// ==UserScript==
// @name         IMDb Watchlist — Pick Random
// @namespace    https://github.com/imdb-watchlist-pick-random
// @version      1.1.1
// @downloadURL  https://raw.githubusercontent.com/ripxsip/web-userscripts/main/imdb-watchlist-pick-random.user.js
// @updateURL    https://raw.githubusercontent.com/ripxsip/web-userscripts/main/imdb-watchlist-pick-random.user.js
// @description  Adds a "Pick random" button next to the sort control on an IMDb watchlist, chart (Top 250) or any list, and opens a random movie or TV show from it.
// @author       OpenCode
// @match        https://www.imdb.com/user/*/watchlist*
// @match        https://www.imdb.com/list/*
// @match        https://www.imdb.com/chart/*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=imdb.com
// @grant        none
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  const BTN_ID = 'imdb-pick-random';
  const STATUS_ID = 'imdb-pick-random-status';
  const TITLE_URL = 'https://www.imdb.com/title/';

  // The main column of a watchlist/list or a chart page. Scoping to it keeps
  // sidebar recommendations and ads out of the random pool.
  const LIST_ROOT_SELECTOR =
    '[data-testid="list-page-mc-list-content"], [data-testid="chart-layout-main-column"]';

  const CHART_ROOT_SELECTOR = '[data-testid="chart-layout-main-column"]';
  const LIST_ITEM_SELECTOR = 'li.ipc-metadata-list-summary-item, .ipc-poster-card';
  const PRIMARY_LINK_SELECTORS = [
    'a.ipc-title-link-wrapper[href*="/title/tt"]',
    '.ipc-poster-card__poster[href*="/title/tt"]',
    'h3 a[href*="/title/tt"]',
    'a[href*="/title/tt"]'
  ];

  // IMDb paginates long watchlists and lists at 250 titles per page.
  const PAGE_SIZE = 250;
  const MAX_PAGES = 50;

  // __NEXT_DATA__ is a snapshot of the URL the document was loaded with.
  const INITIAL_URL_KEY = urlStateKey(window.location.href);

  // A small die icon, drawn in currentColor so it matches IMDb's light/dark themes.
  const DICE_ICON =
    '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" ' +
    'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" ' +
    'stroke-linejoin="round" style="margin-right:6px;flex-shrink:0" aria-hidden="true">' +
    '<rect x="3" y="3" width="18" height="18" rx="4"></rect>' +
    '<circle cx="8.2" cy="8.2" r="1.15" fill="currentColor" stroke="none"></circle>' +
    '<circle cx="15.8" cy="8.2" r="1.15" fill="currentColor" stroke="none"></circle>' +
    '<circle cx="12" cy="12" r="1.15" fill="currentColor" stroke="none"></circle>' +
    '<circle cx="8.2" cy="15.8" r="1.15" fill="currentColor" stroke="none"></circle>' +
    '<circle cx="15.8" cy="15.8" r="1.15" fill="currentColor" stroke="none"></circle>' +
    '</svg>';

  function getNextData() {
    const el = document.getElementById('__NEXT_DATA__');
    if (!el) return null;
    try {
      return JSON.parse(el.textContent);
    } catch (err) {
      return null;
    }
  }

  // Watchlists and custom lists keep their first batch in mainColumnData.*,
  // chart pages (Top 250, Top 250 TV, box office, ...) use pageData.chartTitles.
  function getListData() {
    const data = getNextData();
    const pageProps = data && data.props && data.props.pageProps;
    if (!pageProps) return { search: null, total: null };

    const main = pageProps.mainColumnData;
    const list = main && (main.predefinedList || main.list || main.titleList);
    const listSearch = list && list.titleListItemSearch;
    const chartTitles = pageProps.pageData && pageProps.pageData.chartTitles;
    const search = listSearch || chartTitles || null;

    return {
      search: search,
      total: (search && search.total) || pageProps.totalItems || null
    };
  }

  function idsFromSearch(search) {
    const ids = [];
    const edges = (search && search.edges) || [];

    for (const edge of edges) {
      const id =
        (edge && edge.listItem && edge.listItem.id) ||
        (edge && edge.title && edge.title.id) ||
        (edge && edge.node && edge.node.id) ||
        (edge && edge.id);

      if (id && /^tt\d+$/.test(id)) ids.push(id);
    }

    return ids;
  }

  function pageKind() {
    if (document.querySelector(CHART_ROOT_SELECTOR)) return 'chart';
    if (/\/watchlist\b/.test(window.location.pathname)) return 'watchlist';
    return 'list';
  }

  function urlStateKey(href) {
    try {
      const url = new URL(href);
      return url.pathname + url.search;
    } catch (err) {
      return String(href);
    }
  }

  function currentPageNumber(href) {
    try {
      const url = new URL(href);
      const page = parseInt(url.searchParams.get('page') || '1', 10);
      return page > 0 ? page : 1;
    } catch (err) {
      return 1;
    }
  }

  function pageUrl(href, page) {
    const url = new URL(href);
    if (page <= 1) url.searchParams.delete('page');
    else url.searchParams.set('page', String(page));
    return url.toString();
  }

  function listItemNodes(scope) {
    if (!scope || !scope.querySelectorAll) return [];

    const nodes = Array.from(scope.querySelectorAll(LIST_ITEM_SELECTOR));
    return nodes.filter(function (node) {
      const parent = node.parentElement;
      const ancestor = parent && parent.closest
        ? parent.closest(LIST_ITEM_SELECTOR)
        : null;
      return !ancestor || !scope.contains(ancestor);
    });
  }

  function primaryTitleId(item) {
    for (const selector of PRIMARY_LINK_SELECTORS) {
      const link = item.querySelector(selector);
      if (!link) continue;
      const match = (link.getAttribute('href') || '').match(/\/title\/(tt\d+)/);
      if (match) return match[1];
    }
    return null;
  }

  function extractList(scope) {
    const items = listItemNodes(scope);
    const ids = [];

    for (const item of items) {
      const id = primaryTitleId(item);
      if (id) ids.push(id);
    }

    return { itemCount: items.length, ids: ids };
  }

  function readDomList() {
    const root = document.querySelector(LIST_ROOT_SELECTOR);
    const list = extractList(root || document);

    return {
      root: root,
      itemCount: list.itemCount,
      ids: list.ids,
      idsKey: list.ids.join(',')
    };
  }

  function idsFromDom() {
    return readDomList().ids;
  }

  function listStateMatches(bound) {
    if (urlStateKey(window.location.href) !== bound.urlKey) return false;
    const current = readDomList();
    return current.root === bound.root && current.idsKey === bound.idsKey;
  }

  function totalFromPage() {
    const el = document.querySelector(
      '[data-testid="list-page-mc-total-items"], [data-testid="chart-layout-total-items"]'
    );
    if (!el) return null;

    // "250 Titles" and "1-250 of 300 titles" both end with the total.
    const numbers = el.textContent.match(/\d[\d,]*/g);
    if (!numbers) return null;

    return parseInt(numbers[numbers.length - 1].replace(/,/g, ''), 10);
  }

  function uniqueIds(ids) {
    return Array.from(new Set(ids.filter(function (id) {
      return /^tt\d+$/.test(id);
    })));
  }

  function sleep(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  function setStatus(text) {
    let el = document.getElementById(STATUS_ID);

    if (!text) {
      if (el) el.remove();
      return;
    }

    if (!el) {
      el = document.createElement('div');
      el.id = STATUS_ID;
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      el.style.cssText = [
        'position:fixed',
        'left:50%',
        'bottom:24px',
        'transform:translateX(-50%)',
        'z-index:2147483647',
        'max-width:calc(100vw - 32px)',
        'padding:10px 16px',
        'border-radius:8px',
        'background:rgba(0,0,0,.82)',
        'color:#fff',
        'font:500 14px/1.4 Roboto,Helvetica,Arial,sans-serif',
        'box-shadow:0 4px 18px rgba(0,0,0,.3)',
        'pointer-events:none',
        'text-align:center'
      ].join(';');
      document.body.appendChild(el);
    }

    el.textContent = text;
  }

  async function waitForListDom(startKey) {
    const deadline = Date.now() + 4000;
    let lastRoot = null;
    let lastCount = -1;
    let stable = 0;
    let emptyStable = 0;

    while (Date.now() < deadline) {
      if (urlStateKey(window.location.href) !== startKey) return 'changed';
      const state = readDomList();

      if (state.itemCount > 0) {
        if (state.root === lastRoot && state.itemCount === lastCount) stable++;
        else stable = 0;
        if (stable >= 1) return 'ready';
      } else if (state.root) {
        if (state.root === lastRoot && state.itemCount === lastCount) emptyStable++;
        else emptyStable = 0;
        if (emptyStable >= 5 && document.readyState === 'complete') return 'empty';
      } else {
        stable = 0;
        emptyStable = 0;
      }

      lastRoot = state.root;
      lastCount = state.itemCount;
      await sleep(150);
    }

    if (urlStateKey(window.location.href) !== startKey) return 'changed';
    const state = readDomList();
    if (state.itemCount > 0) return 'ready';
    if (state.root) return 'empty';
    return 'missing';
  }

  async function fetchListPage(url) {
    const response = await fetch(url, {
      credentials: 'same-origin',
      headers: { Accept: 'text/html' }
    });
    if (!response.ok) throw new Error('HTTP ' + response.status);

    const html = await response.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const root = doc.querySelector(LIST_ROOT_SELECTOR);
    return extractList(root || doc);
  }

  // Charts render every title at once. Long watchlists and lists are paginated
  // at 250 titles per page and do not load more on scroll, so the remaining
  // pages are fetched with the current query (sort, filter, view) preserved.
  // The rendered DOM is authoritative; __NEXT_DATA__ is only a fallback before
  // render and only when its URL still matches the current page.
  async function collectIds() {
    const startUrl = window.location.href;
    const startKey = urlStateKey(startUrl);
    const snapshotValid = startKey === INITIAL_URL_KEY;
    const list = snapshotValid ? getListData() : { search: null, total: null };

    const domStatus = await waitForListDom(startKey);
    if (domStatus === 'changed') {
      throw new Error('The list changed while loading titles. Please try again.');
    }

    const initialDom = readDomList();
    const isChart = !!document.querySelector(CHART_ROOT_SELECTOR);

    if (isChart) {
      if (initialDom.itemCount > 0) return uniqueIds(initialDom.ids);
      if (initialDom.root) return [];
      return snapshotValid ? uniqueIds(idsFromSearch(list.search)) : [];
    }

    // An existing list container with no items is an empty (filtered) list.
    // Never fall back to the stale __NEXT_DATA__ snapshot in that case.
    if (initialDom.root && initialDom.itemCount === 0) return [];

    let ids = uniqueIds(initialDom.ids);
    let collectedItems = initialDom.itemCount;

    if (!ids.length && !initialDom.root) {
      if (!snapshotValid) return [];
      ids = uniqueIds(idsFromSearch(list.search));
      collectedItems = ids.length;
    }

    const seen = new Set(ids);
    const pageTotal = totalFromPage();
    const expected = pageTotal || (snapshotValid ? list.total : null) || null;
    const currentPage = currentPageNumber(startUrl);

    let totalPages;
    if (expected !== null) {
      totalPages = Math.min(MAX_PAGES, Math.max(currentPage, Math.ceil(expected / PAGE_SIZE)));
    } else {
      totalPages = Math.min(
        MAX_PAGES,
        currentPage + (initialDom.itemCount >= PAGE_SIZE ? 1 : 0)
      );
    }

    const bound = {
      urlKey: startKey,
      root: initialDom.root,
      idsKey: initialDom.ids.join(',')
    };
    const kind = pageKind();
    let page = 1;

    while (page <= totalPages) {
      if (page === currentPage) {
        page++;
        continue;
      }
      if (expected !== null && collectedItems >= expected) break;
      if (!listStateMatches(bound)) {
        throw new Error('The list changed while loading titles. Please try again.');
      }

      setStatus('Loading ' + kind + '… ' + seen.size + (expected ? ' / ' + expected : ''));

      let result;
      try {
        result = await fetchListPage(pageUrl(startUrl, page));
      } catch (err) {
        console.warn('[IMDb Pick Random] Could not load page ' + page + ':', err);
        break;
      }

      if (!listStateMatches(bound)) {
        throw new Error('The list changed while loading titles. Please try again.');
      }
      if (!result.itemCount) break;

      let added = 0;
      for (const id of result.ids) {
        if (!seen.has(id)) {
          seen.add(id);
          added++;
        }
      }
      collectedItems += result.itemCount;

      // No new ids usually means the site ignored the page parameter.
      if (!added) break;

      if (expected === null && result.itemCount >= PAGE_SIZE && page < MAX_PAGES) {
        totalPages = Math.min(MAX_PAGES, Math.max(totalPages, page + 1));
      }
      page++;
    }

    if (!listStateMatches(bound)) {
      throw new Error('The list changed while loading titles. Please try again.');
    }

    return uniqueIds(Array.from(seen));
  }

  function randomIndex(length) {
    if (length <= 1) return 0;

    // Rejection sampling avoids modulo bias.
    const ceiling = Math.floor(4294967296 / length) * length;
    const buffer = new Uint32Array(1);
    let value;

    do {
      crypto.getRandomValues(buffer);
      value = buffer[0];
    } while (value >= ceiling);

    return value % length;
  }

  let picking = false;

  function resetPickingState() {
    picking = false;

    const button = document.getElementById(BTN_ID);
    if (button) {
      button.disabled = false;
      button.removeAttribute('aria-busy');
      const label = button.querySelector('.ipc-btn__text');
      if (label) label.textContent = 'Pick random';
    }

    setStatus('');
  }

  async function pickRandomTitle() {
    if (picking) return;

    const button = document.getElementById(BTN_ID);
    if (!button || button.disabled) return;

    const label = button.querySelector('.ipc-btn__text');
    const originalLabel = label ? label.textContent : 'Pick random';

    picking = true;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    if (label) label.textContent = 'Picking…';

    try {
      const ids = await collectIds();

      if (!ids.length) {
        throw new Error('No titles found in this ' + pageKind() + '.');
      }

      const id = ids[randomIndex(ids.length)];
      setStatus('Opening a random title…');

      // Reset before navigating so a bfcache restore never brings back a
      // disabled "Picking…" button.
      picking = false;
      button.disabled = false;
      button.removeAttribute('aria-busy');
      if (label) label.textContent = originalLabel;

      window.location.assign(TITLE_URL + id + '/');
    } catch (err) {
      console.error('[IMDb Pick Random]', err);
      setStatus((err && err.message) || 'Could not pick a title.');

      picking = false;
      button.disabled = false;
      button.removeAttribute('aria-busy');
      if (label) label.textContent = originalLabel;

      setTimeout(function () {
        setStatus('');
      }, 4000);
    }
  }

  function ensureButton() {
    if (document.getElementById(BTN_ID)) return;

    const sortContainer = document.querySelector('[data-testid="sort-container"]');
    if (!sortContainer) return;

    // The sort control is present on watchlists, custom lists and chart pages.
    const sortSelect = sortContainer.querySelector('#sort-by-selector, [data-testid="sort-by-select"]');
    if (!sortSelect) return;

    const button = document.createElement('button');
    button.id = BTN_ID;
    button.type = 'button';
    button.className = [
      'ipc-btn',
      'ipc-btn--single-padding',
      'ipc-btn--center-align-content',
      'ipc-btn--default-height',
      'ipc-btn--core-base',
      'ipc-btn--theme-base',
      'ipc-btn--button-radius',
      'ipc-btn--on-textSecondary',
      'ipc-text-button'
    ].join(' ');
    button.style.cssText = 'margin-right:8px;flex-shrink:0;white-space:nowrap;';
    button.title = 'Pick a random title from this ' + pageKind();
    button.setAttribute('aria-label', 'Pick a random title from this ' + pageKind());
    button.innerHTML = DICE_ICON + '<span class="ipc-btn__text">Pick random</span>';
    button.addEventListener('click', pickRandomTitle);

    // Insert before the sort control, i.e. directly to the left of "List order".
    sortContainer.insertBefore(button, sortContainer.firstElementChild);
  }

  window.addEventListener('pageshow', function (event) {
    if (!event.persisted) return;
    resetPickingState();
    ensureButton();
  });

  ensureButton();

  // IMDb re-renders the toolbar when the sort order or view changes.
  // Put the button back if React removes it.
  let scheduled = false;
  const observer = new MutationObserver(function () {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(function () {
      scheduled = false;
      ensureButton();
    });
  });

  observer.observe(document.body, { childList: true, subtree: true });
})();
