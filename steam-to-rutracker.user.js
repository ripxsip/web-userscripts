// ==UserScript==
// @name         Steam → RuTracker
// @namespace    https://github.com/ripxsip/web-userscripts
// @version      1.7.1
// @downloadURL  https://raw.githubusercontent.com/ripxsip/web-userscripts/main/steam-to-rutracker.user.js
// @updateURL    https://raw.githubusercontent.com/ripxsip/web-userscripts/main/steam-to-rutracker.user.js
// @description  Adds a "Скачать" button on Steam store pages that opens a RuTracker search, plus HowLongToBeat playtimes in the store's right column.
// @author       ripxsip
// @match        https://store.steampowered.com/app/*
// @match        https://store.steampowered.com/agecheck/app/*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=rutracker.org
// @grant        GM_xmlhttpRequest
// @connect      howlongtobeat.com
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  const BTN_ID = 'steam-rutracker-btn';
  const PILL_ID = 'steam-hltb-times';
  const ROW_MAIN_ID = 'steam-hltb-row-main';
  const ROW_PLUS_ID = 'steam-hltb-row-plus';
  const ROW_FULL_ID = 'steam-hltb-row-full';
  const ROW_ALL_ID = 'steam-hltb-row-all';
  const GRID_MAIN_ID = 'steam-hltb-grid-main';
  const GRID_PLUS_ID = 'steam-hltb-grid-plus';
  const GRID_FULL_ID = 'steam-hltb-grid-full';
  const GRID_ALL_ID = 'steam-hltb-grid-all';
  const SEARCH_URL = 'https://rutracker.org/forum/tracker.php?nm=';
  // RuTracker's f[] matches one forum and does NOT pull in its subforums, so the
  // whole "Игры" tree has to be spelled out. Windows: f=5 itself plus every genre
  // subforum, old games, anthologies and the archive. Then native/Wine games for
  // Linux and Mac. Consoles, mobile, mods, soundtracks and gameplay-video sections
  // are deliberately left out. Ids are from rutracker.org/forum/index.php?map.
  const SEARCH_FORUMS = [
    5, 635, 127, 2203, 647, 646, 50, 53, 1008, 900, 128, 2204, 278, 52, 54, 51,
    2226, 2118, 1310, 2410, 2205, 2225, 2206, 1007, 2228, 68,
    960, 537, 637,
    899, 1992, 2059,
  ];
  // o=10 sorts by seeders, s=2 is descending (that is RuTracker's own encoding).
  const SEARCH_ORDER = 'o=10&s=2';
  const LABEL = 'Скачать';

  // Download arrow, drawn in currentColor so it fits Steam's blue button.
  const ICON =
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" ' +
    'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
    'stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M12 3v12"></path><path d="m7 11 5 5 5-5"></path><path d="M4 20h16"></path>' +
    '</svg>';

  const CLOCK =
    '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" ' +
    'fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" ' +
    'stroke-linejoin="round" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="9"></circle><path d="M12 7v5l3.5 2"></path>' +
    '</svg>';

  function cleanName(raw) {
    return (raw || '')
      .replace(/\s*[™®©℗]\s*/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // The store page heading holds the plain title ("Kingdom Come: Deliverance").
  function getGameName() {
    const heading = document.querySelector('#appHubAppName, .apphub_AppName');
    const fromDom = cleanName(heading && heading.textContent);
    if (fromDom) return fromDom;

    // Age-gated pages may hide the store layout; the tab title still has it.
    // A title shaped like "<game> on Steam" / "Steam :: <game>" is the only one
    // worth parsing: anything else means Steam served an error page, and a button
    // searching for "Site Error" is worse than no button.
    const title = document.title || '';
    if (!/\s+on\s+Steam\s*$/i.test(title) && !/^Steam\s*::\s*/i.test(title)) return '';

    return cleanName(
      title
        .replace(/^Save\s+\d+%\s+on\s+/i, '')
        .replace(/\s+on\s+Steam\s*$/i, '')
        .replace(/^Steam\s*::\s*/i, '')
    );
  }

  function getAppId() {
    const match = (location.pathname || '').match(/\/app\/(\d+)/);
    return match ? match[1] : '';
  }

  // Games only, most seeded first: the tracker search otherwise mixes in movies,
  // soundtracks and books with the same title.
  function searchUrl(name) {
    return (
      SEARCH_URL +
      encodeURIComponent(name) +
      SEARCH_FORUMS.map(function (id) { return '&f[]=' + id; }).join('') +
      '&' + SEARCH_ORDER
    );
  }

  function addStyle() {
    if (document.getElementById(BTN_ID + '-style')) return;

    const style = document.createElement('style');
    style.id = BTN_ID + '-style';
    style.textContent =
      '#' + BTN_ID + '{text-decoration:none;margin-left:8px;}' +
      // Keep the icon inside Steam's span so its 15px side padding is symmetric.
      // No flex here: an inline-flex span shifts the whole button off the text
      // baseline, and the button no longer lines up with "Community Hub".
      '#' + BTN_ID + ' > span{white-space:nowrap;}' +
      '#' + BTN_ID + ' svg{display:inline-block;vertical-align:middle;margin-right:6px;margin-top:-2px;}' +
      '#appHubAppName + #' + BTN_ID + '{margin:10px 0 0;}' +
      '#' + BTN_ID + '.steam-rutracker-float{position:fixed;top:10px;right:10px;margin:0;' +
      'z-index:2147483647;box-shadow:0 2px 10px rgba(0,0,0,.4);}' +
      '#' + PILL_ID + '{display:inline-block;margin-left:12px;vertical-align:middle;' +
      'font-size:11px;line-height:1.3;color:#8f98a0;text-decoration:none;white-space:nowrap;}' +
      '#' + PILL_ID + ':hover{color:#c6d4df;}' +
      '#' + PILL_ID + ' svg{display:inline-block;vertical-align:-2px;margin-right:4px;}' +
      // Placeholder state: rows and the pill exist at full size while the lookup
      // runs, so the right column does not jump when the numbers land.
      '.steam-hltb-pending{color:#8f98a0;opacity:.65;cursor:default;}' +
      '#' + PILL_ID + '.steam-hltb-pending:hover{color:#8f98a0;}';
    document.head.appendChild(style);
  }

  // ---------------------------------------------------------------- HowLongToBeat

  const HLTB = 'https://howlongtobeat.com';
  const HLTB_TOKEN_URL = HLTB + '/api/search/site/init';
  const HLTB_SEARCH_URL = HLTB + '/api/search/site';
  const CACHE_PREFIX = 'steam-hltb5:';
  const SKIP_NAME = /\b(soundtrack|ost|demo|playtest|dedicated server|sdk|beta)\b/i;
  // Compilations (GOTY, Legendary Edition...), multiplayer-only titles and DLC
  // entries (for a Steam DLC page) are what a store page can actually be.
  const GAME_TYPES = { game: true, compil: true, multi: true, dlc: true };

  // HLTB has no public API. The site itself searches through a token-gated
  // JSON endpoint, which only answers when the request looks like it comes from
  // howlongtobeat.com: GM_xmlhttpRequest is the only way to send that Referer.

  // Only successful lookups are stored: a record is "the last numbers we knew",
  // and every visit re-checks HLTB anyway, so it never needs an age gate.
  function cacheRead(appid) {
    try {
      const raw = localStorage.getItem(CACHE_PREFIX + appid);
      const record = raw && JSON.parse(raw);
      return record && record.main ? record : null;
    } catch (error) {
      return null;
    }
  }

  function cacheWrite(appid, record) {
    record.ts = Date.now();
    try {
      localStorage.setItem(CACHE_PREFIX + appid, JSON.stringify(record));
    } catch (error) {
      /* private mode or quota: the pill just gets fetched again next time */
    }
  }

  function parseJson(text, what) {
    try {
      return JSON.parse(text);
    } catch (error) {
      throw new Error('HLTB ' + what + ': not JSON (endpoint moved or request blocked)');
    }
  }

  function request(url, options) {
    options = options || {};
    return new Promise(function (resolve, reject) {
      GM_xmlhttpRequest({
        method: options.method || 'GET',
        url: url,
        headers: options.headers || { Referer: HLTB + '/' },
        data: options.data,
        timeout: 15000,
        onload: resolve,
        onerror: function () { reject(new Error('HLTB: network error')); },
        ontimeout: function () { reject(new Error('HLTB: timeout')); },
      });
    });
  }

  // The token embeds the caller's IP and User-Agent hash, so it is only valid
  // for requests made from this browser.
  let tokenPromise = null;

  function hltbToken() {
    if (!tokenPromise) {
      tokenPromise = request(HLTB_TOKEN_URL)
        .then(function (response) {
          if (response.status !== 200) throw new Error('HLTB init: HTTP ' + response.status);
          const token = parseJson(response.responseText, 'init').token;
          if (!token) throw new Error('HLTB init: no token');
          return token;
        })
        .catch(function (error) {
          tokenPromise = null;
          throw error;
        });
    }
    return tokenPromise;
  }

  function hltbSearch(name, isRetry) {
    const body = JSON.stringify({
      searchType: 'games',
      searchTerms: name.split(/\s+/).filter(Boolean),
      searchPage: 1,
      size: 10,
    });

    return hltbToken()
      .then(function (token) {
        return request(HLTB_SEARCH_URL, {
          method: 'POST',
          headers: {
            Referer: HLTB + '/',
            'Content-Type': 'application/json',
            'x-auth-token': token,
          },
          data: body,
        });
      })
      .then(function (response) {
        if (response.status === 403 && !isRetry) {
          tokenPromise = null; // expired: grab a fresh one and try once more
          return hltbSearch(name, true);
        }
        if (response.status === 429) {
          const error = new Error('HLTB: rate limited');
          error.rate = true;
          throw error;
        }
        if (response.status !== 200) throw new Error('HLTB search: HTTP ' + response.status);
        return parseJson(response.responseText, 'search').data || [];
      });
  }

  // The game page is server-rendered and carries the Steam app id, which is the
  // only reliable way to tell "Doom (1993)" from "Doom (2016)".
  function hltbGame(id) {
    return request(HLTB + '/game/' + id).then(function (response) {
      if (response.status !== 200) return null;
      const script = response.responseText.match(
        /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/
      );
      if (!script) return null;

      const page = parseJson(script[1], 'game');
      const props = page && page.props && page.props.pageProps;
      const games = props && props.game && props.game.data && props.game.data.game;
      const game = games && games[0];
      if (!game) return null;

      return {
        steam: String(game.profile_steam || 0),
        steamAlt: String(game.profile_steam_alt || 0),
        parent: String(game.game_parent || 0),
        name: game.game_name,
        main: game.comp_main,
        plus: game.comp_plus,
        full: game.comp_100,
      };
    });
  }

  // Steam titles are localized on ru pages, HLTB only knows English ones.
  // appdetails is same-origin, so a plain fetch is enough.
  async function steamDetails(appid) {
    const controller = new AbortController();
    const timer = setTimeout(function () { controller.abort(); }, 10000);
    try {
      const response = await fetch('/api/appdetails?appids=' + appid + '&l=english', {
        signal: controller.signal,
      });
      if (!response.ok) return null;
      const json = await response.json();
      const entry = json && json[appid];
      return entry && entry.success ? entry.data : null;
    } finally {
      clearTimeout(timer);
    }
  }

  function yearFrom(value) {
    const match = String(value || '').match(/(19|20)\d{2}/);
    return match ? parseInt(match[0], 10) : null;
  }

  const ROMAN = {
    x: '10', ix: '9', viii: '8', vii: '7', vi: '6',
    iv: '4', v: '5', iii: '3', ii: '2', i: '1',
  };

  function normTitle(raw) {
    return (raw || '')
      .toLowerCase()
      .replace(/[™®©℗’'`]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\b(x|ix|viii|vii|vi|iv|v|iii|ii|i)\b/g, function (token) { return ROMAN[token]; })
      .trim();
  }

  function similarity(a, b) {
    const left = a.split(' ').filter(Boolean);
    const right = b.split(' ').filter(Boolean);
    if (!left.length || !right.length) return 0;

    const counts = {};
    left.forEach(function (token) { counts[token] = (counts[token] || 0) + 1; });
    let shared = 0;
    right.forEach(function (token) {
      if (counts[token]) {
        counts[token] -= 1;
        shared += 1;
      }
    });
    return (2 * shared) / (left.length + right.length);
  }

  const EDITION_RE = new RegExp(
    '\\b(?:remastered|remake|revamped|reforged|special|enhanced|definitive|ultimate|complete|' +
    'premium|deluxe|gold|legendary|collector[’\']?s|anniversary|director[’\']?s|digital|standard|' +
    'extended|goty|game of the year|hd)\\b(?:\\s+(?:edition|cut|version))?',
    'gi'
  );

  // HLTB search is token-based and drops the base entry when edition words are
  // present ("... Wild Hunt — Remastered" returns only the remastered page).
  function nameVariants(raw) {
    const variants = [];
    function add(value) {
      const name = cleanName(value);
      if (name && variants.indexOf(name) === -1) variants.push(name);
    }

    add(raw);
    add(
      raw
        .replace(/\s*[([][^)\]]*[)\]]/g, ' ')
        .replace(EDITION_RE, ' ')
        .replace(/\s*[-–—:]\s*$/, '')
    );
    if (variants[1]) add(variants[1].split(/\s+[-–—]\s+|:\s*/)[0]);

    return variants.slice(0, 3);
  }

  function gatherCandidates(name) {
    const variants = nameVariants(name);
    const found = [];
    const seen = {};
    const target = normTitle(name);

    function step(index) {
      if (index >= variants.length) return Promise.resolve(found);

      return hltbSearch(variants[index]).then(function (results) {
        results.forEach(function (game) {
          if (!game || !GAME_TYPES[game.game_type] || seen[game.game_id]) return;
          const platforms = String(game.profile_platform || '');
          if (platforms && !/(^|,\s*)PC(,|$)/.test(platforms)) return;
          seen[game.game_id] = true;
          found.push(game);
        });

        const exact = found.some(function (game) { return normTitle(game.game_name) === target; });
        return exact || found.length >= 10 ? found : step(index + 1);
      });
    }

    return step(0);
  }

  function rankCandidates(pool, name, year) {
    const target = normTitle(name);

    return pool
      .map(function (game) {
        const title = normTitle(game.game_name);
        return {
          game: game,
          exact: title === target,
          similarity: similarity(title, target),
          yearDiff: year && game.release_world ? Math.abs(yearFrom(game.release_world) - year) : null,
        };
      })
      .sort(function (a, b) {
        if (a.exact !== b.exact) return a.exact ? -1 : 1;
        const left = a.yearDiff === null ? 99 : a.yearDiff;
        const right = b.yearDiff === null ? 99 : b.yearDiff;
        return left === right ? b.similarity - a.similarity : left - right;
      });
  }

  function makeRecord(game, page, appid) {
    const record = {
      id: game.game_id,
      name: (page && page.name) || game.game_name,
      main: (page && page.main) || game.comp_main,
      plus: (page && page.plus) || game.comp_plus,
      full: (page && page.full) || game.comp_100,
    };
    cacheWrite(appid, record);
    return record;
  }

  // HLTB has no "all DLC" metric, but every story DLC gets its own entry, so the
  // total is the sum of their "main + extras" times for the DLCs of this game.
  function titlePrefixes(name) {
    const stripped = cleanName(
      name
        .replace(/\s*[([][^)\]]*[)\]]/g, ' ')
        .replace(EDITION_RE, ' ')
        .replace(/\s*[-–—:]\s*$/, '')
    );
    return [normTitle(name) + ' ', normTitle(stripped) + ' '].filter(function (value, index, all) {
      return value.trim().length > 1 && all.indexOf(value) === index;
    });
  }

  function dlcTotal(pool, base, details) {
    const prefixes = titlePrefixes(base.name);
    const steamIds = ((details && details.dlc) || []).map(String);
    const candidates = pool
      .filter(function (entry) {
        const title = normTitle(entry.game_name);
        return (
          entry.game_type === 'dlc' &&
          entry.comp_plus > 0 &&
          prefixes.some(function (prefix) { return title.indexOf(prefix) === 0; })
        );
      })
      .slice(0, 6);

    return candidates.reduce(function (chain, candidate) {
      return chain.then(function (total) {
        return hltbGame(candidate.game_id)
          .catch(function () { return null; })
          .then(function (page) {
            if (!page) return total;
            // Either HLTB says this DLC belongs to our game, or Steam lists it here.
            const mine =
              page.parent === String(base.id) ||
              (page.steam !== '0' && steamIds.indexOf(page.steam) !== -1);
            return mine ? total + (page.plus || candidate.comp_plus) : total;
          });
      });
    }, Promise.resolve(0));
  }

  async function resolveHltb(appid) {
    const details = await steamDetails(appid).catch(function () { return null; });
    const kind = details && details.type;
    if (kind && kind !== 'game' && kind !== 'dlc') return null;
    const wantsDlc = kind === 'dlc';

    const name = cleanName(details && details.name) || getGameName();
    if (!name || SKIP_NAME.test(name)) return null;

    const year = yearFrom(details && details.release_date && details.release_date.date);
    const pool = await gatherCandidates(name);
    if (!pool.length) return null;

    const ranked = rankCandidates(pool, name, year).filter(function (candidate) {
      return wantsDlc ? candidate.game.game_type === 'dlc' : candidate.game.game_type !== 'dlc';
    });
    if (!ranked.length) return null;

    // Two passes: the base entry is known long before the DLC total is summed,
    // so the first rows are handed to the page right away instead of waiting for
    // the slower DLC lookups.
    async function finish(game, page) {
      const record = makeRecord(game, page, appid);
      publish(record, false);

      if (!wantsDlc && record.main) {
        try {
          const extra = await dlcTotal(pool, record, details);
          // 0 means "checked, there is none"; a missing key means "not known yet",
          // which keeps the row from flickering while the DLC pass is running.
          record.all = extra > 0 ? extra : 0;
        } catch (error) {
          /* unknown: leave "All DLC" alone rather than claiming there is none */
        }
      }

      cacheWrite(appid, record);
      publish(record, true);
      return record;
    }

    let linkedElsewhere = false;

    for (const candidate of ranked.slice(0, 3)) {
      const page = await hltbGame(candidate.game.game_id).catch(function () { return null; });
      if (!page) continue;
      if (page.steam === appid || page.steamAlt === appid) return finish(candidate.game, page);
      if (page.steam !== '0' || page.steamAlt !== '0') linkedElsewhere = true;
    }

    // Candidates that know their Steam app id but point at another one are a
    // different release: a title match there would show the wrong playtime.
    if (linkedElsewhere) return null;

    // Pages without a Steam link can only be trusted when the title matches exactly.
    const best = ranked[0];
    const confident = best && best.exact && (best.yearDiff === null || best.yearDiff <= 1);
    return confident ? finish(best.game, null) : null;
  }

  let lookup = null;

  // Stale-while-revalidate: the numbers kept from the last visit are painted
  // straight away and a full lookup always runs behind them. renderTimes() only
  // patches values that changed, so a match that is still valid does not flicker,
  // and a failed or empty re-check leaves the shown numbers alone instead of
  // blanking the column.
  function getHltb(appid) {
    const known = cacheRead(appid);

    if (!lookup) {
      lookup = resolveHltb(appid).catch(function (error) {
        console.debug('[steam-hltb]', error && (error.message || error));
        return null;
      });
    }

    return known ? Promise.resolve(known) : lookup;
  }

  function formatTime(seconds) {
    if (!seconds || seconds < 60) return '';
    const hours = Math.round(seconds / 3600);
    if (hours >= 1) return hours + (hours === 1 ? ' hour' : ' hours');
    const minutes = Math.round(seconds / 60);
    return minutes + (minutes === 1 ? ' minute' : ' minutes');
  }

  // ---------------------------------------------------------------- rendering

  const PENDING = '…';
  // Rows and grid cells are addressed by id, so the order they are created in
  // never matters: each one is placed relative to the ones that already exist.
  const ROW_ORDER = [ROW_MAIN_ID, ROW_PLUS_ID, ROW_FULL_ID, ROW_ALL_ID];
  const GRID_ORDER = [GRID_MAIN_ID, GRID_PLUS_ID, GRID_FULL_ID, GRID_ALL_ID];

  // True until the lookup produces a final answer: skeletons are only allowed
  // before that point, otherwise a row removed for having no data comes back.
  let awaiting = true;

  function hltbLink(record, value, title) {
    const link = document.createElement('a');
    link.href = HLTB + '/game/' + record.id;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.title = title;
    link.textContent = value;
    return link;
  }

  function setCell(cell, record, value, title) {
    if (!cell) return;

    const link = cell.querySelector('a');
    if (!value) {
      // A filled row never downgrades back to a placeholder.
      if (link || cell.querySelector('.steam-hltb-pending')) return;
      const dot = document.createElement('span');
      dot.className = 'steam-hltb-pending';
      dot.textContent = PENDING;
      cell.textContent = '';
      cell.appendChild(dot);
      return;
    }

    if (link && link.textContent === value) {
      if (link.title !== title) link.title = title;
      return;
    }

    cell.textContent = '';
    cell.appendChild(hltbLink(record, value, title));
  }

  // Copy of Steam's own row markup ("Разработчик: ..."): the .dev_row/.subtitle/
  // .summary classes bring the uppercase 10px label, the flex layout and colors.
  function glanceRow(id, label) {
    const row = document.createElement('div');
    row.className = 'dev_row';
    row.id = id;

    const name = document.createElement('div');
    name.className = 'subtitle column';
    name.textContent = label;

    const cell = document.createElement('div');
    cell.className = 'summary column';

    row.appendChild(name);
    row.appendChild(cell);
    return row;
  }

  // Right after "Дата выхода", and always in main → extras → all-DLC order even
  // when a later row lands first.
  function placeRow(column, row) {
    const self = ROW_ORDER.indexOf(row.id);

    for (let index = self + 1; index < ROW_ORDER.length; index += 1) {
      const next = document.getElementById(ROW_ORDER[index]);
      if (next && next.parentNode === column) {
        next.insertAdjacentElement('beforebegin', row);
        return;
      }
    }

    let anchor = column.querySelector('.release_date');
    for (let index = 0; index < self; index += 1) {
      const node = document.getElementById(ROW_ORDER[index]);
      if (node && node.parentNode === column) anchor = node;
    }

    if (anchor && anchor.parentNode === column) anchor.insertAdjacentElement('afterend', row);
    else column.appendChild(row);
  }

  function placeRowValue(column, id, label, record, value, hint, final) {
    let row = document.getElementById(id);
    if (row && row.parentNode !== column) row = null;

    if (!value) {
      // On the final pass the rows mirror HLTB, not the cache: a value that the
      // re-check no longer reports has to go, not just an empty placeholder.
      if (row && final) row.remove();
      return;
    }

    if (!row) {
      row = glanceRow(id, label);
      placeRow(column, row);
    }
    setCell(row.querySelector('.summary.column'), record, value, hint);
  }

  // Narrow layouts drop .release_date/.dev_row and show #appHeaderGridContainer
  // instead, so the same data has to exist as a grid cell pair there too.
  function gridPair(id, label) {
    const name = document.createElement('div');
    name.className = 'grid_label';
    name.id = id + '-label';
    name.textContent = label;

    const cell = document.createElement('div');
    cell.className = 'grid_content';
    cell.id = id;
    return [name, cell];
  }

  function placeGridValue(grid, id, label, record, value, hint, final) {
    let cell = document.getElementById(id);
    if (!cell && value) {
      const pair = gridPair(id, label);
      grid.appendChild(pair[0]);
      grid.appendChild(pair[1]);
      cell = pair[1];
    }
    if (!cell) return;

    if (!value) {
      if (final) {
        const caption = document.getElementById(id + '-label');
        if (caption) caption.remove();
        cell.remove();
      }
      return;
    }
    setCell(cell, record, value, hint);
  }

  // Placeholder rows go in before the first request, so the column keeps its
  // height and the numbers replace text in place instead of pushing the layout.
  function renderPending() {
    if (!awaiting) return;

    const column = document.querySelector('.glance_ctn_responsive_left');
    if (column) {
      [
        [ROW_MAIN_ID, 'Main story:'],
        [ROW_PLUS_ID, 'Main + extras:'],
        [ROW_FULL_ID, 'Completionist:'],
      ].forEach(function (entry) {
        let row = document.getElementById(entry[0]);
        if (row && row.parentNode !== column) row = null;
        if (!row) {
          row = glanceRow(entry[0], entry[1]);
          placeRow(column, row);
        }
        setCell(row.querySelector('.summary.column'), null, '', '');
      });
    }

    const grid = document.getElementById('appHeaderGridContainer');
    if (grid) {
      [
        [GRID_MAIN_ID, 'Main story'],
        [GRID_PLUS_ID, 'Main + extras'],
        [GRID_FULL_ID, 'Completionist'],
      ].forEach(function (entry) {
        let cell = document.getElementById(entry[0]);
        if (!cell) {
          const pair = gridPair(entry[0], entry[1]);
          grid.appendChild(pair[0]);
          grid.appendChild(pair[1]);
          cell = pair[1];
        }
        setCell(cell, null, '', '');
      });
    }

    if (!column && !grid) ensurePill();
  }

  function clearPending() {
    ROW_ORDER.forEach(function (id) {
      const row = document.getElementById(id);
      if (row && !row.querySelector('a')) row.remove();
    });

    GRID_ORDER.forEach(function (id) {
      const cell = document.getElementById(id);
      if (!cell || cell.querySelector('a')) return;
      const caption = document.getElementById(id + '-label');
      if (caption) caption.remove();
      cell.remove();
    });

    const pill = document.getElementById(PILL_ID);
    if (pill && !pill.hasAttribute('href')) pill.remove();
  }

  function renderTimes(record, final) {
    if (!record || !record.main) return false;

    const main = formatTime(record.main);
    if (!main) return false;

    const plus = formatTime(record.plus);
    const full = formatTime(record.full);
    const all = formatTime(record.all);
    // A record saved before the DLC pass finished has no `all` key at all; do not
    // read that as "this game has no DLC" and drop a row we already show.
    const settled = final && record.all !== undefined;
    const hint =
      'HowLongToBeat — “' + (record.name || '') + '”\n' +
      'Main story: ' + main +
      (plus ? '\nMain + extras: ' + plus : '') +
      (full ? '\nCompletionist: ' + full : '') +
      (all ? '\nAll DLC: ' + all : '') +
      '\nOpen on HowLongToBeat';

    const column = document.querySelector('.glance_ctn_responsive_left');
    const grid = document.getElementById('appHeaderGridContainer');

    if (column) {
      placeRowValue(column, ROW_MAIN_ID, 'Main story:', record, main, hint, final);
      placeRowValue(column, ROW_PLUS_ID, 'Main + extras:', record, plus, hint, final);
      placeRowValue(column, ROW_FULL_ID, 'Completionist:', record, full, hint, final);
      placeRowValue(column, ROW_ALL_ID, 'All DLC:', record, all, hint, settled);
    }

    if (grid) {
      placeGridValue(grid, GRID_MAIN_ID, 'Main story', record, main, hint, final);
      placeGridValue(grid, GRID_PLUS_ID, 'Main + extras', record, plus, hint, final);
      placeGridValue(grid, GRID_FULL_ID, 'Completionist', record, full, hint, final);
      placeGridValue(grid, GRID_ALL_ID, 'All DLC', record, all, hint, settled);
    }

    if (!column && !grid) renderPill(record, main, plus, full, all, hint);
    return true;
  }

  // Handed to the page twice per lookup: main + extras as soon as the entry is
  // found, and everything again once the DLC pass is done (final = the value is
  // settled, so rows for missing metrics can be dropped).
  function publish(record, final) {
    if (!record || !record.main) return;
    renderTimes(record, final === true);
  }

  // Pages without the store's right column (age gate and the like): nothing to
  // style, so fall back to a small line next to the download button.
  function pillHost() {
    const btn = document.getElementById(BTN_ID);
    // The age-gate fallback is a floating button; there is no room for a pill there.
    if (btn && btn.classList.contains('steam-rutracker-float')) return null;
    if (btn && btn.parentNode) return { node: btn, append: false };

    const header = document.querySelector('.apphub_OtherSiteInfo');
    if (header) return { node: header, append: true };

    const heading = document.querySelector('#appHubAppName, .apphub_AppName');
    if (heading) return { node: heading, append: false };
    return null;
  }

  function ensurePill() {
    let pill = document.getElementById(PILL_ID);
    if (pill) return pill;

    const host = pillHost();
    if (!host) return null;

    pill = document.createElement('a');
    pill.id = PILL_ID;
    pill.className = 'steam-hltb-pending';
    pill.innerHTML = CLOCK + '<span>HowLongToBeat…</span>';

    addStyle();
    if (host.append) host.node.appendChild(pill);
    else host.node.insertAdjacentElement('afterend', pill);
    return pill;
  }

  function renderPill(record, main, plus, full, all, hint) {
    const pill = ensurePill();
    if (!pill) return;

    const text =
      'Main story ' + main +
      (plus ? ' · Main + extras ' + plus : '') +
      (full ? ' · Completionist ' + full : '') +
      (all ? ' · All DLC ' + all : '');
    if (pill.dataset.text === text) return;

    pill.dataset.text = text;
    pill.classList.remove('steam-hltb-pending');
    pill.href = HLTB + '/game/' + record.id;
    pill.target = '_blank';
    pill.rel = 'noopener noreferrer';
    pill.title = hint;
    pill.innerHTML = CLOCK;

    const span = document.createElement('span');
    span.textContent = text;
    pill.appendChild(span);
  }

  function ensureTimes() {
    const appid = getAppId();
    if (!appid) return;
    if (typeof GM_xmlhttpRequest !== 'function') return;
    if (!document.querySelector('.glance_ctn, .apphub_OtherSiteInfo, #appHubAppName, .apphub_AppName')) return;

    renderPending();

    getHltb(appid)
      .then(function (record) {
        awaiting = false;
        // No playtimes at all: drop the placeholders instead of leaving "…" up.
        if (!record || !renderTimes(record, true)) clearPending();
      })
      .catch(function (error) {
        awaiting = false;
        clearPending();
        console.debug('[steam-hltb]', error && (error.message || error));
      });
  }

  // ---------------------------------------------------------------- page glue

  function ensureButton() {
    if (document.getElementById(BTN_ID)) return;

    const name = getGameName();
    if (!name) return;

    const btn = document.createElement('a');
    btn.id = BTN_ID;
    btn.className = 'btnv6_blue_hoverfade btn_medium';
    btn.href = searchUrl(name);
    btn.target = '_blank';
    btn.rel = 'noopener noreferrer';
    btn.title = 'Найти «' + name + '» на RuTracker';
    btn.innerHTML = '<span>' + ICON + '<span>' + LABEL + '</span></span>';

    // Next to "Community Hub" in the header; fall back to under the title,
    // and to a floating button on age-gate pages that have no store header.
    const header = document.querySelector('.apphub_OtherSiteInfo');
    const heading = document.querySelector('#appHubAppName, .apphub_AppName');

    if (header) header.appendChild(btn);
    else if (heading) heading.insertAdjacentElement('afterend', btn);
    else {
      btn.classList.add('steam-rutracker-float');
      document.body.appendChild(btn);
    }

    addStyle();
  }

  ensureButton();
  ensureTimes();

  // Steam renders parts of the header after load and on resize (responsive layout),
  // so put the widgets back if they disappear.
  let scheduled = false;
  new MutationObserver(function () {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(function () {
      scheduled = false;
      // Wait for Steam's layout: without it ensureButton() would insert the
      // floating fallback on every page.
      if (!document.querySelector('.apphub_OtherSiteInfo, #appHubAppName, .apphub_AppName')) return;
      ensureButton();
      ensureTimes();
    });
  }).observe(document.body, { childList: true, subtree: true });
})();
