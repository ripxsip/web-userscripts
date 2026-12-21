// ==UserScript==
// @name         Steam → RuTracker
// @namespace    https://github.com/ripxsip/web-userscripts
// @version      1.8.1
// @downloadURL  https://raw.githubusercontent.com/ripxsip/web-userscripts/main/steam-to-rutracker.user.js
// @updateURL    https://raw.githubusercontent.com/ripxsip/web-userscripts/main/steam-to-rutracker.user.js
// @description  Adds a "Скачать" button on Steam store pages that opens a RuTracker search, plus HowLongToBeat playtimes and Metacritic scores in the store's right column.
// @author       ripxsip
// @match        https://store.steampowered.com/app/*
// @match        https://store.steampowered.com/agecheck/app/*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=rutracker.org
// @grant        GM_xmlhttpRequest
// @connect      howlongtobeat.com
// @connect      backend.metacritic.com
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
  const MC_ROW_ID = 'steam-metacritic-row';
  const MC_GRID_ID = 'steam-metacritic-grid';
  const MC_PILL_ID = 'steam-metacritic-pill';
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
      '#' + PILL_ID + ',#' + MC_PILL_ID + '{display:inline-block;margin-left:12px;vertical-align:middle;' +
      'font-size:11px;line-height:1.3;color:#8f98a0;text-decoration:none;white-space:nowrap;}' +
      '#' + PILL_ID + ':hover,#' + MC_PILL_ID + ':hover{color:#c6d4df;}' +
      '#' + PILL_ID + ' svg{display:inline-block;vertical-align:-2px;margin-right:4px;}' +
      // Placeholder state: rows and the pill exist at full size while the lookup
      // runs, so the right column does not jump when the numbers land.
      '.steam-hltb-pending{color:#8f98a0;opacity:.65;cursor:default;}' +
      '#' + PILL_ID + '.steam-hltb-pending:hover{color:#8f98a0;}' +
      '.steam-mc-pending{color:#8f98a0;opacity:.65;cursor:default;}' +
      '#' + MC_PILL_ID + '.steam-mc-pending:hover{color:#8f98a0;}' +
      '.steam-mc-score{font-weight:600;}' +
      '.steam-mc-high{color:#6dc849;}' +
      '.steam-mc-mid{color:#ffbd3f;}' +
      '.steam-mc-low{color:#ff6874;}';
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

  function cacheRemove(appid) {
    try {
      localStorage.removeItem(CACHE_PREFIX + appid);
    } catch (error) {
      /* private mode or quota: nothing to clear */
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
      if (response.status !== 200) throw new Error('HLTB game: HTTP ' + response.status);
      const script = response.responseText.match(
        /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/
      );
      if (!script) throw new Error('HLTB game: no page data');

      const page = parseJson(script[1], 'game');
      const props = page && page.props && page.props.pageProps;
      const games = props && props.game && props.game.data && props.game.data.game;
      const game = games && games[0];
      if (!game) throw new Error('HLTB game: no game entry');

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
  // appdetails is same-origin, so a plain fetch is enough. Both HLTB and
  // Metacritic need it, so the promise is memoized per app id.
  let detailsAppId = '';
  let detailsPromise = null;

  function requestSteamDetails(appid) {
    const controller = new AbortController();
    const timer = setTimeout(function () { controller.abort(); }, 10000);
    return fetch('/api/appdetails?appids=' + appid + '&l=english', {
      signal: controller.signal,
    })
      .then(function (response) {
        if (!response.ok) throw new Error('Steam appdetails: HTTP ' + response.status);
        return response.json();
      })
      .then(function (json) {
        const entry = json && json[appid];
        return entry && entry.success ? entry.data : null;
      })
      .finally(function () {
        clearTimeout(timer);
      });
  }

  function steamDetails(appid) {
    if (detailsAppId !== appid || !detailsPromise) {
      detailsAppId = appid;
      detailsPromise = requestSteamDetails(appid);
    }
    return detailsPromise;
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

  function makeRecord(game, page) {
    const record = {
      id: game.game_id,
      name: (page && page.name) || game.game_name,
      main: (page && page.main) || game.comp_main,
      plus: (page && page.plus) || game.comp_plus,
      full: (page && page.full) || game.comp_100,
    };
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

  function dlcTotal(pool, base, page, details) {
    const prefixes = titlePrefixes(base.name);
    const steamIds = ((details && details.dlc) || []).map(String);
    const pageSteam = page
      ? [page.steam, page.steamAlt].filter(function (id) { return id && id !== '0'; })
      : [];

    // The matched record can be a remaster/edition while HLTB DLC records point
    // at the plain base entry, so accept the base id from the pool when it is
    // the same Steam app or the base title of this record.
    const baseIds = new Set([String(base.id)]);
    if (page && page.parent && page.parent !== '0') baseIds.add(String(page.parent));
    const baseTitles = [normTitle(base.name)];
    prefixes.forEach(function (prefix) { baseTitles.push(prefix.trim()); });
    pool.forEach(function (entry) {
      if (!entry || entry.game_type === 'dlc') return;
      const id = String(entry.game_id);
      if (baseIds.has(id)) return;
      const sameSteam =
        (entry.profile_steam && pageSteam.indexOf(String(entry.profile_steam)) !== -1) ||
        (entry.profile_steam_alt && pageSteam.indexOf(String(entry.profile_steam_alt)) !== -1);
      if (sameSteam || baseTitles.indexOf(normTitle(entry.game_name)) !== -1) baseIds.add(id);
    });

    const candidates = pool.filter(function (entry) {
      const title = normTitle(entry.game_name);
      return (
        entry.game_type === 'dlc' &&
        entry.comp_plus > 0 &&
        prefixes.some(function (prefix) { return title.indexOf(prefix) === 0; })
      );
    });

    return candidates.reduce(function (chain, candidate) {
      return chain.then(function (total) {
        return hltbGame(candidate.game_id).then(function (dlcPage) {
          // Either HLTB says this DLC belongs to our game (or its base entry),
          // or Steam lists it here.
          const mine =
            baseIds.has(String(dlcPage.parent)) ||
            (dlcPage.steam !== '0' && steamIds.indexOf(dlcPage.steam) !== -1);
          return mine ? total + (dlcPage.plus || candidate.comp_plus) : total;
        });
      });
    }, Promise.resolve(0));
  }

  async function resolveHltb(appid) {
    const details = await steamDetails(appid);
    const kind = details && details.type;
    if (kind && kind !== 'game' && kind !== 'dlc') return { status: 'empty' };
    const wantsDlc = kind === 'dlc';

    const name = cleanName(details && details.name) || getGameName();
    if (!name || SKIP_NAME.test(name)) return { status: 'empty' };

    const year = yearFrom(details && details.release_date && details.release_date.date);
    const pool = await gatherCandidates(name);
    if (!pool.length) return { status: 'empty' };

    const ranked = rankCandidates(pool, name, year).filter(function (candidate) {
      return wantsDlc ? candidate.game.game_type === 'dlc' : candidate.game.game_type !== 'dlc';
    });
    if (!ranked.length) return { status: 'empty' };

    // Two passes: the base entry is known long before the DLC total is summed,
    // so the first rows are handed to the page right away instead of waiting for
    // the slower DLC lookups.
    async function finish(game, page) {
      const record = makeRecord(game, page);
      publish(record, false);

      let cacheable = true;
      if (wantsDlc) {
        record.all = 0;
      } else if (record.main) {
        try {
          const extra = await dlcTotal(pool, record, page, details);
          // 0 means "checked, there is none"; a missing key means "not known yet",
          // which keeps the row from flickering while the DLC pass is running.
          record.all = extra > 0 ? extra : 0;
        } catch (error) {
          // Unknown: leave "All DLC" and the cached record alone rather than
          // claiming there is none.
          cacheable = false;
        }
      }

      // Only replace the cached numbers once the DLC pass is done, so a failed
      // pass keeps the previously saved "all" value for the next visit.
      if (cacheable) {
        cacheWrite(appid, record);
        publish(record, true);
      }
      return { status: 'ok', record: record };
    }

    let linkedElsewhere = false;

    for (const candidate of ranked.slice(0, 3)) {
      const page = await hltbGame(candidate.game.game_id);
      if (page.steam === appid || page.steamAlt === appid) return finish(candidate.game, page);
      if (page.steam !== '0' || page.steamAlt !== '0') linkedElsewhere = true;
    }

    // Candidates that know their Steam app id but point at another one are a
    // different release: a title match there would show the wrong playtime.
    if (linkedElsewhere) return { status: 'empty' };

    // Pages without a Steam link can only be trusted when the title matches exactly.
    const best = ranked[0];
    const confident = best && best.exact && (best.yearDiff === null || best.yearDiff <= 1);
    return confident ? finish(best.game, null) : { status: 'empty' };
  }

  let lookup = null;

  // Stale-while-revalidate: the numbers kept from the last visit are painted
  // straight away and a full lookup always runs behind them. renderTimes() only
  // patches values that changed, so a match that is still valid does not flicker.
  // A final empty answer clears the cache and the rows; a failed re-check keeps
  // both.
  function getHltb(appid) {
    const known = cacheRead(appid);

    if (!lookup) {
      lookup = resolveHltb(appid)
        .then(function (result) {
          if (result.status === 'empty') {
            cacheRemove(appid);
            clearTimes();
            return null;
          }
          return result.record;
        })
        .catch(function (error) {
          console.debug('[steam-hltb]', error && (error.message || error));
          return null;
        });
    }

    return known ? Promise.resolve(known) : lookup;
  }

  // ---------------------------------------------------------------- Metacritic

  const MC_SITE = 'https://www.metacritic.com';
  const MC_BACKEND = 'https://backend.metacritic.com';
  const MC_PAGE_URL = MC_BACKEND + '/composer/metacritic/pages/games-user-reviews/';
  const MC_SEARCH_URL = MC_BACKEND + '/finder/metacritic/search/';
  const MC_CACHE_PREFIX = 'steam-mc1:';

  // Metacritic has no public API. Its page composer endpoint returns clean JSON
  // with the product (and per-platform critic scores) plus the user score. The
  // platform segment matters: the default page score is the lead platform's,
  // which for a PC store page can be the wrong version (PS5 vs PC).
  function metacriticSlug(url) {
    const match = /\/game\/(?:[^/?#]+\/)*([^/?#]+)/i.exec(String(url || ''));
    const slug = match && match[1].toLowerCase();
    return slug && /^[a-z0-9-]+$/.test(slug) ? slug : '';
  }

  function metacriticSiteUrl(slug) {
    return MC_SITE + '/game/' + slug + '/';
  }

  function mcParseJson(text) {
    try {
      return JSON.parse(text);
    } catch (error) {
      throw new Error('Metacritic: not JSON (endpoint moved or request blocked)');
    }
  }

  function mcRequest(url) {
    return new Promise(function (resolve, reject) {
      GM_xmlhttpRequest({
        method: 'GET',
        url: url,
        headers: { Referer: MC_SITE + '/', Accept: 'application/json' },
        timeout: 15000,
        onload: resolve,
        onerror: function () { reject(new Error('Metacritic: network error')); },
        ontimeout: function () { reject(new Error('Metacritic: timeout')); },
      });
    });
  }

  function mcCacheRead(appid) {
    try {
      const raw = localStorage.getItem(MC_CACHE_PREFIX + appid);
      const record = raw && JSON.parse(raw);
      if (!record || !record.slug) return null;
      const hasCritics = typeof record.critics === 'number';
      const hasUsers = typeof record.users === 'number';
      return hasCritics || hasUsers ? record : null;
    } catch (error) {
      return null;
    }
  }

  function mcCacheWrite(appid, record) {
    record.ts = Date.now();
    try {
      localStorage.setItem(MC_CACHE_PREFIX + appid, JSON.stringify(record));
    } catch (error) {
      /* private mode or quota: the row just gets fetched again next time */
    }
  }

  function mcCacheRemove(appid) {
    try {
      localStorage.removeItem(MC_CACHE_PREFIX + appid);
    } catch (error) {
      /* private mode or quota: nothing to clear */
    }
  }

  function mcFindComponent(components, name) {
    for (let index = 0; index < (components || []).length; index += 1) {
      const component = components[index];
      const meta = component && component.meta;
      const item = component && component.data && component.data.item;
      if (meta && meta.componentName === name && item) return item;
    }
    return null;
  }

  function mcPage(slug) {
    // Without an explicit filterBySentiment the composer sometimes drops the
    // user-score-summary component (Gwent: The Witcher Card Game) while still
    // returning the critic score; "all" makes the user summary load reliably.
    const url = MC_PAGE_URL + encodeURIComponent(slug) + '/platform/pc/web?filterBySentiment=all';
    return mcRequest(url).then(function (response) {
      if (response.status !== 200) throw new Error('Metacritic page: HTTP ' + response.status);
      const json = mcParseJson(response.responseText);
      const product = mcFindComponent(json && json.components, 'product');
      const user = mcFindComponent(json && json.components, 'user-score-summary');
      const platforms = product && Array.isArray(product.platforms) ? product.platforms : [];
      const pc = platforms.find(function (entry) { return entry && entry.slug === 'pc'; });
      const critic = pc && pc.criticScoreSummary;
      const critics = critic && typeof critic.score === 'number' ? critic.score : null;
      const users = user && typeof user.score === 'number' ? user.score : null;
      if (critics === null && users === null) return null;
      return {
        slug: slug,
        title: product && product.title,
        pcYear: pc ? yearFrom(pc.releaseDate) : null,
        critics: critics,
        criticCount: (critic && critic.reviewCount) || 0,
        users: users,
        userCount: (user && user.reviewCount) || 0,
      };
    });
  }

  function mcSearch(name) {
    const url =
      MC_SEARCH_URL +
      encodeURIComponent(name) +
      '/web?offset=0&limit=20&mcoTypeId=13&componentName=search&componentType=SearchResult';
    return mcRequest(url).then(function (response) {
      if (response.status !== 200) throw new Error('Metacritic search: HTTP ' + response.status);
      const json = mcParseJson(response.responseText);
      const items = json && json.data && json.data.items;
      return Array.isArray(items) ? items : [];
    });
  }

  // Steam's appdetails normally carries the exact Metacritic URL. A few games
  // have no metacritic block there (Black Myth: Wukong), so fall back to the
  // Metacritic search: only an exact normalized title match with the same PC
  // release year is accepted, and several verified candidates mean "ambiguous,
  // show nothing". No fuzzy matching, no edition guessing.
  async function mcFindByTitle(details) {
    const name = cleanName(details.name);
    const year = yearFrom(details.release_date && details.release_date.date);
    if (!name || !year) return null;
    const target = normTitle(name);
    if (!target) return null;

    const items = await mcSearch(name);
    const seen = {};
    const slugs = [];
    items.forEach(function (item) {
      if (!item || item.type !== 'game-title' || !item.slug) return;
      if (normTitle(item.title) !== target || seen[item.slug]) return;
      seen[item.slug] = true;
      slugs.push(item.slug);
    });
    // Too many same-name entries is a sign of a generic title; leave it alone.
    if (!slugs.length || slugs.length > 4) return null;

    const verified = [];
    for (const slug of slugs) {
      const page = await mcPage(slug);
      if (!page) continue;
      if (normTitle(page.title) !== target) continue;
      if (page.pcYear !== year) continue;
      verified.push({ slug: slug, page: page });
    }

    return verified.length === 1 ? verified[0] : null;
  }

  function mcRecord(source, details, page, slug) {
    const critics =
      page && typeof page.critics === 'number'
        ? page.critics
        : source && typeof source.score === 'number'
          ? source.score
          : null;
    const users = page && typeof page.users === 'number' ? page.users : null;
    if (critics === null && users === null) return null;
    return {
      slug: slug,
      title: (page && page.title) || (details && details.name) || '',
      critics: critics,
      criticCount: (page && page.criticCount) || 0,
      users: users,
      userCount: (page && page.userCount) || 0,
    };
  }

  async function resolveMetacritic(appid) {
    const details = await steamDetails(appid);
    if (!details || details.type !== 'game') return { status: 'empty' };

    const source = details.metacritic;
    const slug = source ? metacriticSlug(source.url) : '';

    if (slug) {
      // Steam already knows the PC critic score: paint it while Metacritic answers.
      // Skip that when a cached record is on screen so its user score does not
      // blink back to a placeholder during the re-check.
      if (!mcCacheRead(appid) && typeof source.score === 'number') {
        const partial = mcRecord(source, details, null, slug);
        if (partial) publishMetacritic(partial, false);
      }

      let page;
      try {
        page = await mcPage(slug);
      } catch (error) {
        console.debug('[steam-mc]', error && (error.message || error));
        // Network/HTTP failure is transient: keep the cached row when there is
        // one; without a cache, Steam's own critic score is still usable.
        if (mcCacheRead(appid)) throw error;
        const partial =
          typeof source.score === 'number' ? mcRecord(source, details, null, slug) : null;
        if (partial) return { status: 'ok', record: partial };
        throw error;
      }

      if (!page) {
        // The composer answered with no scores at all: the old cache is stale.
        mcCacheRemove(appid);
        const partial =
          typeof source.score === 'number' ? mcRecord(source, details, null, slug) : null;
        if (partial) {
          publishMetacritic(partial, true);
          return { status: 'ok', record: partial };
        }
        return { status: 'empty' };
      }

      const record = mcRecord(source, details, page, slug);
      if (!record) return { status: 'empty' };
      mcCacheWrite(appid, record);
      publishMetacritic(record, true);
      return { status: 'ok', record: record };
    }

    const found = await mcFindByTitle(details);
    if (!found) return { status: 'empty' };

    const record = mcRecord(null, details, found.page, found.slug);
    if (!record) return { status: 'empty' };
    mcCacheWrite(appid, record);
    publishMetacritic(record, true);
    return { status: 'ok', record: record };
  }

  let mcLookup = null;

  // Same stale-while-revalidate contract as HLTB: cached scores are painted at
  // once, the Metacritic re-check always runs behind them, and a failed check
  // leaves the numbers on screen instead of blanking the row. A final empty
  // answer deletes the cache and the row.
  function getMetacritic(appid) {
    const known = mcCacheRead(appid);

    if (!mcLookup) {
      mcLookup = resolveMetacritic(appid)
        .then(function (result) {
          if (result.status === 'empty') {
            mcCacheRemove(appid);
            clearMetacritic();
            return null;
          }
          return result.record;
        })
        .catch(function (error) {
          console.debug('[steam-mc]', error && (error.message || error));
          return null;
        });
    }

    return known ? Promise.resolve(known) : mcLookup;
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
  let mcAwaiting = true;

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

  // A final empty answer removes every HLTB row, including previously filled ones.
  function clearTimes() {
    ROW_ORDER.forEach(function (id) {
      const row = document.getElementById(id);
      if (row) row.remove();
    });

    GRID_ORDER.forEach(function (id) {
      const cell = document.getElementById(id);
      if (cell) cell.remove();
      const caption = document.getElementById(id + '-label');
      if (caption) caption.remove();
    });

    const pill = document.getElementById(PILL_ID);
    if (pill) pill.remove();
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

  // ---------------------------------------------------------------- Metacritic rendering

  function formatCount(value) {
    return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function mcClass(kind, score) {
    if (kind === 'critics') {
      if (score >= 81) return 'steam-mc-high';
      if (score >= 61) return 'steam-mc-mid';
      return 'steam-mc-low';
    }
    if (score >= 7.5) return 'steam-mc-high';
    if (score >= 5) return 'steam-mc-mid';
    return 'steam-mc-low';
  }

  function mcHint(record, critics, users) {
    const lines = ['Metacritic' + (record.title ? ' — “' + record.title + '”' : '') + ' (PC)'];
    if (critics !== null) {
      lines.push(
        'Critics: ' + critics +
        (record.criticCount ? ' (' + formatCount(record.criticCount) + ' critic reviews)' : '')
      );
    }
    if (users !== null) {
      lines.push(
        'Users: ' + users.toFixed(1) +
        (record.userCount ? ' (' + formatCount(record.userCount) + ' user ratings)' : '')
      );
    }
    lines.push('Open on Metacritic');
    return lines.join('\n');
  }

  function mcValues(record, final) {
    if (!record || !record.slug) return null;
    const critics = typeof record.critics === 'number' && isFinite(record.critics)
      ? Math.round(record.critics) : null;
    const users = typeof record.users === 'number' && isFinite(record.users)
      ? record.users : null;
    if (critics === null && users === null) return null;
    return {
      critics: critics,
      users: users,
      pendingUsers: critics !== null && users === null && final !== true,
      hint: mcHint(record, critics, users),
    };
  }

  function mcKey(record, values) {
    return [
      record.slug,
      values.critics,
      values.users,
      values.pendingUsers ? 1 : 0,
      record.criticCount || 0,
      record.userCount || 0,
      record.title || '',
    ].join('|');
  }

  function mcAppend(parent, values) {
    function score(text, cls) {
      const span = document.createElement('span');
      span.className = 'steam-mc-score ' + cls;
      span.textContent = text;
      return span;
    }

    if (values.critics !== null) {
      parent.appendChild(document.createTextNode('Critics '));
      parent.appendChild(score(String(values.critics), mcClass('critics', values.critics)));
    }
    if (values.critics !== null && (values.users !== null || values.pendingUsers)) {
      parent.appendChild(document.createTextNode(' · '));
    }
    if (values.users !== null) {
      parent.appendChild(document.createTextNode('Users '));
      parent.appendChild(score(values.users.toFixed(1), mcClass('users', values.users)));
    } else if (values.pendingUsers) {
      parent.appendChild(document.createTextNode('Users '));
      const dot = document.createElement('span');
      dot.className = 'steam-mc-pending';
      dot.textContent = PENDING;
      parent.appendChild(dot);
    }
  }

  function setMcPending(cell) {
    if (!cell || cell.querySelector('a') || cell.querySelector('.steam-mc-pending')) return;
    cell.removeAttribute('data-mc-key');
    cell.textContent = '';
    const dot = document.createElement('span');
    dot.className = 'steam-mc-pending';
    dot.textContent = PENDING;
    cell.appendChild(dot);
  }

  function setMcCell(cell, record, final) {
    if (!cell) return;
    const values = mcValues(record, final);
    if (!values) return;

    const key = mcKey(record, values);
    if (cell.dataset.mcKey === key && cell.querySelector('a')) return;

    const link = document.createElement('a');
    link.href = metacriticSiteUrl(record.slug);
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.title = values.hint;
    mcAppend(link, values);

    cell.dataset.mcKey = key;
    cell.textContent = '';
    cell.appendChild(link);
  }

  // The Metacritic row sits right under Steam's Recent/All reviews block and
  // above Release Date, so it reads as part of the store header.
  function placeMcRow(column, row) {
    const reviews = column.querySelector('#userReviews');
    if (reviews && reviews.parentNode === column) {
      if (reviews.nextElementSibling !== row) reviews.insertAdjacentElement('afterend', row);
      return;
    }

    const date = column.querySelector('.release_date');
    if (date && date.parentNode === column) {
      if (date.previousElementSibling !== row) date.insertAdjacentElement('beforebegin', row);
      return;
    }

    if (row.parentNode !== column) column.appendChild(row);
  }

  function placeMcGrid(grid, pair) {
    const firstHltb = document.getElementById(GRID_MAIN_ID + '-label');
    if (firstHltb && firstHltb.parentNode === grid) {
      firstHltb.insertAdjacentElement('beforebegin', pair[0]);
      pair[0].insertAdjacentElement('afterend', pair[1]);
    } else {
      grid.appendChild(pair[0]);
      grid.appendChild(pair[1]);
    }
  }

  function ensureMcPill() {
    let pill = document.getElementById(MC_PILL_ID);
    if (pill) return pill;

    const host = pillHost();
    if (!host) return null;

    pill = document.createElement('a');
    pill.id = MC_PILL_ID;
    pill.className = 'steam-mc-pending';
    pill.textContent = 'Metacritic…';

    addStyle();
    const hltbPill = document.getElementById(PILL_ID);
    if (hltbPill && hltbPill.parentNode) {
      const afterHost = host.append
        ? hltbPill.parentNode === host.node
        : hltbPill.previousElementSibling === host.node;
      if (afterHost) {
        hltbPill.insertAdjacentElement('afterend', pill);
        return pill;
      }
    }
    if (host.append) host.node.appendChild(pill);
    else host.node.insertAdjacentElement('afterend', pill);
    return pill;
  }

  function renderMcPill(record, final) {
    const values = mcValues(record, final);
    if (!values) return false;
    const pill = ensureMcPill();
    if (!pill) return false;

    const key = mcKey(record, values);
    if (pill.dataset.mcKey === key && pill.hasAttribute('href')) return true;

    pill.dataset.mcKey = key;
    pill.classList.remove('steam-mc-pending');
    pill.href = metacriticSiteUrl(record.slug);
    pill.target = '_blank';
    pill.rel = 'noopener noreferrer';
    pill.title = values.hint;
    pill.textContent = '';
    mcAppend(pill, values);
    return true;
  }

  function renderMcPending() {
    if (!mcAwaiting) return;

    const column = document.querySelector('.glance_ctn_responsive_left');
    if (column) {
      let row = document.getElementById(MC_ROW_ID);
      if (row && row.parentNode !== column) {
        row.remove();
        row = null;
      }
      if (!row) row = glanceRow(MC_ROW_ID, 'Metacritic:');
      placeMcRow(column, row);
      setMcPending(row.querySelector('.summary.column'));
    }

    const grid = document.getElementById('appHeaderGridContainer');
    if (grid) {
      let cell = document.getElementById(MC_GRID_ID);
      if (!cell) {
        const pair = gridPair(MC_GRID_ID, 'Metacritic');
        placeMcGrid(grid, pair);
        cell = pair[1];
      }
      setMcPending(cell);
    }

    if (!column && !grid) ensureMcPill();
  }

  function clearMcPending() {
    const row = document.getElementById(MC_ROW_ID);
    if (row && !row.querySelector('a')) row.remove();

    const cell = document.getElementById(MC_GRID_ID);
    if (cell && !cell.querySelector('a')) {
      const caption = document.getElementById(MC_GRID_ID + '-label');
      if (caption) caption.remove();
      cell.remove();
    }

    const pill = document.getElementById(MC_PILL_ID);
    if (pill && !pill.hasAttribute('href')) pill.remove();
  }

  // A final empty answer removes the Metacritic row, including a filled one.
  function clearMetacritic() {
    const row = document.getElementById(MC_ROW_ID);
    if (row) row.remove();

    const cell = document.getElementById(MC_GRID_ID);
    if (cell) cell.remove();
    const caption = document.getElementById(MC_GRID_ID + '-label');
    if (caption) caption.remove();

    const pill = document.getElementById(MC_PILL_ID);
    if (pill) pill.remove();
  }

  function renderMetacritic(record, final) {
    if (!mcValues(record, final)) return false;

    const column = document.querySelector('.glance_ctn_responsive_left');
    const grid = document.getElementById('appHeaderGridContainer');

    if (column) {
      let row = document.getElementById(MC_ROW_ID);
      if (row && row.parentNode !== column) {
        row.remove();
        row = null;
      }
      if (!row) row = glanceRow(MC_ROW_ID, 'Metacritic:');
      placeMcRow(column, row);
      setMcCell(row.querySelector('.summary.column'), record, final);
    }

    if (grid) {
      let cell = document.getElementById(MC_GRID_ID);
      if (!cell) {
        const pair = gridPair(MC_GRID_ID, 'Metacritic');
        placeMcGrid(grid, pair);
        cell = pair[1];
      }
      setMcCell(cell, record, final);
    }

    if (!column && !grid) renderMcPill(record, final);
    return true;
  }

  function publishMetacritic(record, final) {
    if (!record) return;
    renderMetacritic(record, final === true);
  }

  function ensureMcTimes() {
    const appid = getAppId();
    if (!appid) return;
    if (typeof GM_xmlhttpRequest !== 'function') return;
    if (!document.querySelector('.glance_ctn, .apphub_OtherSiteInfo, #appHubAppName, .apphub_AppName')) return;

    renderMcPending();

    getMetacritic(appid)
      .then(function (record) {
        mcAwaiting = false;
        if (!record || !renderMetacritic(record, true)) clearMcPending();
      })
      .catch(function (error) {
        mcAwaiting = false;
        clearMcPending();
        console.debug('[steam-mc]', error && (error.message || error));
      });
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
  ensureMcTimes();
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
      ensureMcTimes();
      ensureTimes();
    });
  }).observe(document.body, { childList: true, subtree: true });
})();
