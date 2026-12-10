// ==UserScript==
// @name         IMDb Watchlist — Pick Random
// @namespace    https://github.com/imdb-watchlist-pick-random
// @version      1.1.0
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

  function listRoot() {
    return document.querySelector(LIST_ROOT_SELECTOR) || document.documentElement;
  }

  function idsFromDom() {
    const ids = new Set();
    const root = document.querySelector(LIST_ROOT_SELECTOR);
    const links = root
      ? root.querySelectorAll('a[href*="/title/tt"]')
      : document.querySelectorAll(
          'li.ipc-metadata-list-summary-item a[href*="/title/tt"], ' +
          '.ipc-poster-card a[href*="/title/tt"]'
        );

    links.forEach(function (link) {
      const match = (link.getAttribute('href') || '').match(/\/title\/(tt\d+)/);
      if (match) ids.add(match[1]);
    });

    return Array.from(ids);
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

  // Charts render every title at once. Watchlists and long lists start with a
  // first batch and load the rest while scrolling, so we accumulate DOM ids.
  // The DOM is preferred over __NEXT_DATA__ because it reflects the current
  // sort order and filters.
  async function collectIds() {
    const list = getListData();
    const search = list.search;
    const expected = totalFromPage() || list.total || null;

    let ids = uniqueIds(idsFromDom());

    if (document.querySelector(CHART_ROOT_SELECTOR)) {
      return ids.length ? ids : uniqueIds(idsFromSearch(search));
    }

    // Before React renders the list, fall back to the page payload.
    if (!ids.length) ids = uniqueIds(idsFromSearch(search));

    const seen = new Set(ids);
    const hasNextPage = !!(search && search.pageInfo && search.pageInfo.hasNextPage);

    if (hasNextPage || (expected !== null && ids.length < expected)) {
      const root = listRoot();
      let lastCount = -1;
      let stalled = 0;

      for (let attempt = 0; attempt < 120; attempt++) {
        if (expected !== null && seen.size >= expected) break;

        setStatus('Loading ' + pageKind() + '… ' + seen.size + (expected ? ' / ' + expected : ''));

        root.scrollIntoView({ block: 'end' });
        window.scrollTo(0, document.documentElement.scrollHeight);
        await sleep(500);

        for (const id of idsFromDom()) seen.add(id);

        if (seen.size === lastCount) {
          stalled++;
          if (stalled >= 12) break;
        } else {
          stalled = 0;
          lastCount = seen.size;
        }
      }

      ids = Array.from(seen);
    }

    return uniqueIds(ids);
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
