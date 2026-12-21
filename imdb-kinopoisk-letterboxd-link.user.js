// ==UserScript==
// @name         IMDb ↔ Кинопоиск ↔ Letterboxd
// @namespace    local.crosslink
// @version      1.4.7
// @downloadURL  https://raw.githubusercontent.com/ripxsip/web-userscripts/main/imdb-kinopoisk-letterboxd-link.user.js
// @updateURL    https://raw.githubusercontent.com/ripxsip/web-userscripts/main/imdb-kinopoisk-letterboxd-link.user.js
// @description  Кнопки перехода между IMDb, Кинопоиском и Letterboxd, поиска на RuTracker и просмотра на kinokino.win
// @match        https://www.imdb.com/title/*
// @match        https://www.kinopoisk.ru/film/*
// @match        https://www.kinopoisk.ru/series/*
// @match        https://letterboxd.com/film/*
// @run-at       document-idle
// @inject-into  auto
// @grant        GM_xmlhttpRequest
// @connect      v3.sg.media-imdb.com
// @connect      www.kinopoisk.ru
// @connect      kinopoisk.ru
// @connect      letterboxd.com
// @connect      query.wikidata.org
// @noframes
// ==/UserScript==

(() => {
  'use strict';

  const IMDB_BTN_ID = 'crosslink-imdb-btn';
  const KP_BTN_ID = 'crosslink-kp-btn';
  const LB_BTN_ID = 'crosslink-lb-btn';
  const WATCH_BTN_ID = 'crosslink-watch-btn';
  const RT_BTN_ID = 'crosslink-rt-btn';
  const BAR_ID = 'crosslink-bar';
  const ALL_BTN_IDS = [IMDB_BTN_ID, KP_BTN_ID, LB_BTN_ID, WATCH_BTN_ID, RT_BTN_ID];

  const IS_KP = location.hostname.endsWith('kinopoisk.ru');
  const IS_LB = location.hostname === 'letterboxd.com' || location.hostname.endsWith('.letterboxd.com');
  const KINOKINO_HOST = 'kinokino.win';

  const BASE_CSS = [
    'display:inline-flex',
    'align-items:center',
    'justify-content:center',
    'gap:6px',
    'box-sizing:border-box',
    'flex:0 0 auto',
    'font-family:inherit',
    'font-size:14px',
    'font-weight:600',
    'line-height:1.25',
    'text-decoration:none',
    'white-space:nowrap',
    'cursor:pointer',
    'border:0',
  ];

  const enc = (value) => encodeURIComponent(value.replace(/\s+/g, ' ').trim());

  let jsonLdCache = { path: null, blocks: [] };

  function parseJsonLdText(text) {
    const trimmed = String(text || '').trim();
    if (!trimmed) return null;

    try {
      return JSON.parse(trimmed);
    } catch (_) {
      const objStart = trimmed.indexOf('{');
      const arrStart = trimmed.indexOf('[');
      const start =
        objStart === -1
          ? arrStart
          : arrStart === -1
            ? objStart
            : Math.min(objStart, arrStart);
      if (start === -1) return null;

      const endChar = trimmed[start] === '[' ? ']' : '}';
      const end = trimmed.lastIndexOf(endChar);
      if (end <= start) return null;

      return JSON.parse(trimmed.slice(start, end + 1));
    }
  }

  function jsonLdBlocks() {
    if (jsonLdCache.path === location.pathname) return jsonLdCache.blocks;

    const blocks = [];
    for (const node of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const parsed = parseJsonLdText(node.textContent);
        if (parsed) blocks.push(...(Array.isArray(parsed) ? parsed : [parsed]));
      } catch (_) {
        // битый JSON-LD игнорируем
      }
    }

    if (blocks.length > 0) jsonLdCache = { path: location.pathname, blocks };
    return blocks;
  }

  function isSupportedPage() {
    if (IS_KP) return /^\/(film|series)\/\d+\/?$/.test(location.pathname);
    if (IS_LB) {
      return /^\/film\/[^/]+(?:\/(?:cast|crew|details|genres|releases))?\/?$/.test(
        location.pathname
      );
    }
    return /^\/title\/tt\d+/.test(location.pathname);
  }

  function imdbIdFromLocation() {
    const match = location.pathname.match(/^\/title\/(tt\d+)/i);
    return match ? match[1].toLowerCase() : null;
  }

  // kinokino.win повторяет пути Кинопоиска: /film/<id>/ и /series/<id>/.
  function toKinokino(kinopoiskHref) {
    if (!kinopoiskHref) return null;

    try {
      const url = new URL(kinopoiskHref, 'https://www.kinopoisk.ru');
      if (!/(^|\.)kinopoisk\.ru$/i.test(url.hostname)) return null;
      if (!/^\/(film|series)\/\d+\/?$/.test(url.pathname)) return null;

      url.protocol = 'https:';
      url.hostname = KINOKINO_HOST;
      url.port = '';
      url.search = '';
      url.hash = '';
      return url.href;
    } catch (_) {
      return null;
    }
  }

  // На IMDb иногда есть прямая ссылка на Кинопоиск в блоке External links.
  // Если её нет в готовых ссылках, ищем URL фильма в данных страницы.
  // Cache the scan by path and DOM version: repeated calls must reuse the
  // found link, while DOM changes trigger a rescan.
  let domVersion = 0;
  let imdbScanCache = { path: null, version: -1, href: null };

  function imdbKinopoiskHref() {
    if (imdbScanCache.path === location.pathname && imdbScanCache.href) {
      return imdbScanCache.href;
    }

    const found = new Map();

    for (const anchor of document.querySelectorAll('a[href*="kinopoisk.ru"]')) {
      const href = (anchor.getAttribute('href') || '')
        .replace(/%2f/gi, '/')
        .replace(/%3a/gi, ':');
      const match = href.match(
        /(?:https?:)?\/\/(?:www\.)?kinopoisk\.ru\/(film|series)\/(\d+)/i
      );
      if (!match) continue;

      const result = `https://www.kinopoisk.ru/${match[1].toLowerCase()}/${match[2]}/`;
      const label = [
        anchor.textContent,
        anchor.getAttribute('title'),
        anchor.getAttribute('aria-label'),
      ]
        .filter(Boolean)
        .join(' ');

      if (/kinopoisk|кинопоиск/i.test(label)) {
        imdbScanCache = { path: location.pathname, version: domVersion, href: result };
        return result;
      }
      found.set(`${match[1].toLowerCase()}/${match[2]}`, result);
    }

    if (found.size === 1) {
      const result = [...found.values()][0];
      imdbScanCache = { path: location.pathname, version: domVersion, href: result };
      return result;
    }

    if (imdbScanCache.path === location.pathname && imdbScanCache.version === domVersion) {
      return imdbScanCache.href;
    }

    const raw = document.documentElement.innerHTML
      .replace(/\\\//g, '/')
      .replace(/%2f/gi, '/')
      .replace(/%3a/gi, ':');
    const rawFound = new Map();

    for (const match of raw.matchAll(
      /(?:https?:)?\/\/(?:www\.)?kinopoisk\.ru\/(film|series)\/(\d+)/gi
    )) {
      rawFound.set(
        `${match[1].toLowerCase()}/${match[2]}`,
        `https://www.kinopoisk.ru/${match[1].toLowerCase()}/${match[2]}/`
      );
    }

    const rawHref = rawFound.size === 1 ? [...rawFound.values()][0] : null;
    imdbScanCache = { path: location.pathname, version: domVersion, href: rawHref };
    return rawHref;
  }

  // На странице фильма Letterboxd обычно есть прямая ссылка на IMDb.
  function letterboxdImdbHref() {
    const anchor =
      document.querySelector('a[data-track-action="IMDb"][href*="imdb.com/title/tt"]') ||
      document.querySelector('a[href*="imdb.com/title/tt"]');
    const match = anchor?.getAttribute('href')?.match(/\/title\/(tt\d+)/i);
    return match ? `https://www.imdb.com/title/${match[1].toLowerCase()}/` : null;
  }

  function letterboxdImdbId() {
    const href = letterboxdImdbHref();
    const match = href?.match(/\/title\/(tt\d+)/i);
    return match ? match[1].toLowerCase() : null;
  }

  function kinopoiskHrefFromUrl(value) {
    if (!value) return null;

    try {
      const url = new URL(value);
      if (!/(^|\.)kinopoisk\.ru$/i.test(url.hostname)) return null;

      const match = url.pathname.match(/^\/(film|series)\/(\d+)(?:\/sr\/\d+)?\/?$/);
      return match ? `https://www.kinopoisk.ru/${match[1].toLowerCase()}/${match[2]}/` : null;
    } catch (_) {
      return null;
    }
  }

  // Разбираем страницу поиска Кинопоиска, если он не сделал редирект
  // сразу на карточку фильма (результаты поиска имеют вид /film/<id>/sr/1/).
  function kinopoiskHrefFromHtml(html, info) {
    let doc;
    try {
      doc = new DOMParser().parseFromString(html, 'text/html');
    } catch (_) {
      return null;
    }

    // Блок .most_wanted («Скорее всего, вы искали») может идти перед отдельным
    // .search_results — обязательно собираем ссылки из всех контейнеров сразу.
    const roots = [...doc.querySelectorAll('.search_results, .most_wanted')];
    const searchRoots = roots.length > 0 ? roots : [doc];
    const seenAnchors = new Set();
    const srAnchors = [];
    const fallbackAnchors = [];

    for (const root of searchRoots) {
      for (const anchor of root.querySelectorAll('a[href*="/sr/"]')) {
        if (!seenAnchors.has(anchor)) {
          seenAnchors.add(anchor);
          srAnchors.push(anchor);
        }
      }
      for (const anchor of root.querySelectorAll('a[href*="/film/"], a[href*="/series/"]')) {
        if (!seenAnchors.has(anchor)) {
          seenAnchors.add(anchor);
          fallbackAnchors.push(anchor);
        }
      }
    }

    const anchors = srAnchors.length > 0 ? srAnchors : fallbackAnchors;
    const candidatesByKey = new Map();

    for (const anchor of anchors) {
      let pathname;
      try {
        pathname = new URL(anchor.getAttribute('href') || '', 'https://www.kinopoisk.ru').pathname;
      } catch (_) {
        continue;
      }

      const match = pathname.match(/^\/(film|series)\/(\d+)(?:\/sr\/\d+)?\/?$/);
      if (!match) continue;

      const card = anchor.closest('.element, .most_wanted');
      const cardText = (
        card?.textContent ||
        anchor.parentElement?.parentElement?.textContent ||
        anchor.parentElement?.textContent ||
        anchor.textContent ||
        ''
      )
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 500);

      const isSerialCard = /\(сериал\)/i.test(cardText);
      const kind = isSerialCard ? 'series' : match[1].toLowerCase();
      const id = match[2];
      const key = `${kind}/${id}`;

      const ruTitle = (card?.querySelector('.name a')?.textContent || anchor.textContent || '').trim();
      const grayText = (card?.querySelector('.gray')?.textContent || '').trim();
      const altTitle = grayText.replace(/,\s*\d+\s*мин.*$/i, '').trim();
      const yearText = (card?.querySelector('.year')?.textContent || cardText).trim();

      const candidate = {
        href: `https://www.kinopoisk.ru/${key}/`,
        ruTitle,
        altTitle,
        yearText,
        context: cardText,
        isMostWanted: Boolean(card?.classList.contains('most_wanted')),
        isSerial: isSerialCard,
        isShort: /короткометражка/i.test(cardText),
      };

      const prev = candidatesByKey.get(key);
      if (!prev || (!prev.ruTitle && candidate.ruTitle)) {
        candidatesByKey.set(key, candidate);
      }
    }

    const found = [...candidatesByKey.values()];
    if (found.length === 0) return null;

    const wantTitles = (
      Array.isArray(info.titles) && info.titles.length > 0 ? info.titles : [info.title]
    )
      .map(normalizeTitle)
      .filter(Boolean);

    let best = null;
    let bestScore = -Infinity;

    for (const item of found) {
      const ruNorm = normalizeTitle(item.ruTitle);
      const altNorm = normalizeTitle(item.altTitle);
      const ctxNorm = normalizeTitle(item.context);

      let titleScore = 0;
      for (const want of wantTitles) {
        if (ruNorm === want || altNorm === want) {
          titleScore = Math.max(titleScore, 6);
        } else if (
          want.length >= 3 &&
          ((ruNorm.length >= 3 && (ruNorm.includes(want) || want.includes(ruNorm))) ||
            (altNorm.length >= 3 && (altNorm.includes(want) || want.includes(altNorm))) ||
            ctxNorm.includes(want))
        ) {
          titleScore = Math.max(titleScore, 3);
        }
      }

      // Не выбираем случайный фильм из .most_wanted только за совпадение года.
      if (wantTitles.length > 0 && titleScore === 0) continue;

      let score = titleScore;
      if (info.year && item.yearText.includes(info.year)) score += 3;
      if (item.isMostWanted) score += 1;
      if (!info.isSeries && item.isSerial) score -= 3;
      if (info.isSeries && !item.isSerial) score -= 2;
      if (item.isShort) score -= 2;

      if (score > bestScore) {
        best = item;
        bestScore = score;
      }
    }

    return best && bestScore > 0 ? best.href : null;
  }

  const wdLookupCache = new Map();
  const wdLookupPending = new Map();

  // Exact lookup by IMDb ID via Wikidata (P345 -> P2603 for films, P2604 for series).
  function resolveKinopoiskByWikidata(imdbId, isSeries, onDone) {
    if (typeof GM_xmlhttpRequest !== 'function' || !imdbId) {
      onDone(null);
      return;
    }

    const cleanId = imdbId.toLowerCase();
    const key = `${cleanId}|${isSeries ? 's' : 'f'}`;
    if (wdLookupCache.has(key)) {
      onDone(wdLookupCache.get(key));
      return;
    }
    if (wdLookupPending.has(key)) {
      wdLookupPending.get(key).push(onDone);
      return;
    }

    const callbacks = [onDone];
    wdLookupPending.set(key, callbacks);

    let finished = false;
    const finish = (href) => {
      if (finished) return;
      finished = true;
      wdLookupPending.delete(key);
      if (href) wdLookupCache.set(key, href);
      for (const callback of callbacks) callback(href);
    };

    const property = isSeries ? 'P2604' : 'P2603';
    const sparql = `SELECT ?kp WHERE { ?item wdt:P345 "${cleanId}" . ?item wdt:${property} ?kp . } LIMIT 1`;

    try {
      GM_xmlhttpRequest({
        method: 'GET',
        url: `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`,
        headers: { Accept: 'application/sparql-results+json' },
        timeout: 8000,
        onload(response) {
          if (response.status !== 200 || !response.responseText) {
            finish(null);
            return;
          }

          let parsed;
          try {
            parsed = JSON.parse(response.responseText);
          } catch (_) {
            finish(null);
            return;
          }

          const bindings = parsed && parsed.results && parsed.results.bindings;
          const kpId = bindings && bindings[0] && bindings[0].kp && bindings[0].kp.value;
          if (!kpId || !/^\d+$/.test(kpId)) {
            finish(null);
            return;
          }

          const kind = isSeries ? 'series' : 'film';
          finish(`https://www.kinopoisk.ru/${kind}/${kpId}/`);
        },
        onerror() {
          finish(null);
        },
        ontimeout() {
          finish(null);
        },
      });
    } catch (_) {
      finish(null);
    }
  }

  const filmLookupCache = new Map();
  const filmLookupPending = new Map();

  // Параллельно запускаем точный поиск по IMDb ID в Wikidata и поиск на Кинопоиске:
  // Wikidata (если есть) считается авторитетной и не перетирается нечётким поиском.
  function resolveKinopoiskFilm(info, onDone) {
    if (typeof GM_xmlhttpRequest !== 'function' || (!info.query && !info.altQuery && !info.imdbId)) {
      return;
    }

    const key = [
      (info.query || '').toLowerCase(),
      (info.altQuery || '').toLowerCase(),
      info.imdbId || '',
    ].join('|');

    if (filmLookupCache.has(key)) {
      const cached = filmLookupCache.get(key);
      onDone(cached.href, cached.authoritative);
      return;
    }
    if (filmLookupPending.has(key)) {
      const state = filmLookupPending.get(key);
      if (state.bestHref) onDone(state.bestHref, state.bestAuthoritative);
      state.callbacks.push(onDone);
      return;
    }

    const state = {
      callbacks: [onDone],
      bestHref: null,
      bestAuthoritative: false,
      remaining: 0,
    };
    filmLookupPending.set(key, state);

    const emit = (href, authoritative) => {
      if (!href) return;
      if (state.bestAuthoritative && !authoritative) return;
      if (href === state.bestHref && (!authoritative || state.bestAuthoritative)) return;

      state.bestHref = href;
      if (authoritative) state.bestAuthoritative = true;
      filmLookupCache.set(key, { href, authoritative: state.bestAuthoritative });

      for (const callback of state.callbacks) callback(href, authoritative);
    };

    const doneOne = () => {
      state.remaining -= 1;
      if (state.remaining <= 0) {
        filmLookupPending.delete(key);
      }
    };

    const runKpQuery = (queryStr, fallbackQuery) => {
      if (!queryStr) {
        doneOne();
        return;
      }

      const searchUrl = `https://www.kinopoisk.ru/index.php?kp_query=${enc(queryStr)}`;
      try {
        GM_xmlhttpRequest({
          method: 'GET',
          url: searchUrl,
          timeout: 10000,
          onload(response) {
            const fromFinalUrl = kinopoiskHrefFromUrl(
              response.finalUrl || response.responseURL || searchUrl
            );
            if (fromFinalUrl) {
              emit(fromFinalUrl, false);
              doneOne();
              return;
            }

            if (response.status === 200 && response.responseText) {
              const fromHtml = kinopoiskHrefFromHtml(response.responseText, info);
              if (fromHtml) {
                emit(fromHtml, false);
                doneOne();
                return;
              }
            }

            if (fallbackQuery && fallbackQuery !== queryStr) {
              runKpQuery(fallbackQuery, null);
              return;
            }
            doneOne();
          },
          onerror() {
            if (fallbackQuery && fallbackQuery !== queryStr) {
              runKpQuery(fallbackQuery, null);
              return;
            }
            doneOne();
          },
          ontimeout() {
            if (fallbackQuery && fallbackQuery !== queryStr) {
              runKpQuery(fallbackQuery, null);
              return;
            }
            doneOne();
          },
        });
      } catch (_) {
        doneOne();
      }
    };

    if (info.imdbId) {
      state.remaining += 1;
      resolveKinopoiskByWikidata(info.imdbId, info.isSeries, (wdHref) => {
        if (wdHref) emit(wdHref, true);
        doneOne();
      });
    }

    if (info.query || info.altQuery) {
      state.remaining += 1;
      const primary = info.query || info.altQuery;
      const secondary = info.query && info.altQuery && info.altQuery !== info.query ? info.altQuery : null;
      runKpQuery(primary, secondary);
    }
  }

  const lbLookupCache = new Map();
  const lbLookupPending = new Map();

  // Проверяем редирект letterboxd.com/imdb/<id>/, чтобы получить прямой URL
  // или откатиться на поиск, если тайтла нет в базе Letterboxd (например, сериал).
  function resolveLetterboxdFilm(imdbId, onDone) {
    if (typeof GM_xmlhttpRequest !== 'function' || !imdbId) return;

    const key = imdbId.toLowerCase();
    if (lbLookupCache.has(key)) {
      onDone(lbLookupCache.get(key));
      return;
    }
    if (lbLookupPending.has(key)) {
      lbLookupPending.get(key).push(onDone);
      return;
    }

    const callbacks = [onDone];
    lbLookupPending.set(key, callbacks);

    let finished = false;
    const finish = (result) => {
      if (finished) return;
      finished = true;
      lbLookupPending.delete(key);
      if (result && (result.url || result.notFound)) lbLookupCache.set(key, result);
      for (const callback of callbacks) callback(result);
    };

    try {
      GM_xmlhttpRequest({
        method: 'GET',
        url: `https://letterboxd.com/imdb/${key}/`,
        timeout: 8000,
        onload(response) {
          const finalUrl = response.finalUrl || response.responseURL || '';
          if (/^https:\/\/letterboxd\.com\/film\/[^/]+\/?/i.test(finalUrl)) {
            finish({ url: finalUrl, notFound: false });
            return;
          }

          if (
            response.status === 404 ||
            (response.status === 200 &&
              /No-one has added|IMDb ID Not found/i.test(response.responseText || ''))
          ) {
            finish({ url: null, notFound: true });
            return;
          }

          finish({ url: null, notFound: false });
        },
        onerror() {
          finish({ url: null, notFound: false });
        },
        ontimeout() {
          finish({ url: null, notFound: false });
        },
      });
    } catch (_) {
      finish({ url: null, notFound: false });
    }
  }

  // Extract the year from a release date or a parenthesized year, not from
  // the first 4-digit number in the title (e.g. "1917 (2019)", "Blade Runner 2049 (2017)").
  function yearOf(...values) {
    const texts = values.map((value) => String(value || '').trim()).filter(Boolean);

    for (const text of texts) {
      const paren = text.match(/\((\d{4})(?:\s*[–—-]\s*\d{0,4})?\)/);
      if (paren) return paren[1];
    }

    const months =
      '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?|январ[ья]|феврал[ья]|марта?|апрел[ья]|ма[йя]|июн[ья]|июл[ья]|августа?|сентябр[ья]|октябр[ья]|ноябр[ья]|декабр[ья])';
    const monthDate = new RegExp(`(?:${months})\\.?\\s+\\d{1,2},?\\s+(\\d{4})\\b|\\b\\d{1,2}\\s+(?:${months})\\.?\\s+(\\d{4})`, 'i');

    for (const text of texts) {
      const date = text.match(/^(\d{4})[-/.]\d{1,2}(?:[-/.]\d{1,2})?(?:\D|$)/);
      if (date) return date[1];

      const year = text.match(/^(\d{4})$/);
      if (year) return year[1];

      const range = text.match(/^(\d{4})\s*[–—-]\s*(?:\d{4})?$/);
      if (range) return range[1];

      const dated = text.match(monthDate);
      if (dated) return dated[1] || dated[2];
    }
    return '';
  }

  // Данные страницы Кинопоиска: русское название, оригинальное название, год.
  // Оригинальное название критично для поиска на IMDb и Letterboxd — русского там может не быть.
  function kinopoiskInfo() {
    const heading = document.querySelector('h1');
    const headingText = (heading?.textContent || '').replace(/\s+/g, ' ').trim();
    const movie =
      jsonLdBlocks().find((block) => block && (block['@type'] === 'Movie' || block['@type'] === 'TVSeries')) ||
      {};

    return {
      ruTitle: (movie.name || headingText.replace(/\s*\(\d{4}\)\s*$/, '')).trim(),
      originalTitle: (
        movie.alternateName ||
        movie.alternativeHeadline ||
        document.querySelector('[class*="originalTitle"]')?.textContent ||
        ''
      ).trim(),
      year: yearOf(movie.datePublished, headingText, document.title),
    };
  }

  function imdbSearchHref(queryTitle, year) {
    const query = [queryTitle, year].filter(Boolean).join(' ');
    return query ? `https://www.imdb.com/find/?q=${enc(query)}&s=tt` : null;
  }

  function letterboxdSearchHref(queryTitle, year) {
    const query = [queryTitle, year].filter(Boolean).join(' ');
    return query ? `https://letterboxd.com/search/films/${enc(query)}/` : null;
  }

  const lookupCache = new Map();
  const lookupPending = new Map();

  function normalizeTitle(value) {
    return String(value || '')
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  }

  // Из подсказок IMDb берём только точное совпадение названия,
  // а год используем, чтобы не попасть на одноимённый ремейк.
  function pickImdbCandidate(list, title, year) {
    const want = normalizeTitle(title);
    const exact = (list || []).filter(
      (item) => item && /^tt\d+$/.test(item.id || '') && normalizeTitle(item.l) === want
    );
    if (exact.length === 0) return null;

    if (year) {
      const sameYear = exact.filter((item) => String(item.y) === String(year));
      if (sameYear.length > 0) {
        return sameYear.find((item) => item.q !== 'video' && item.q !== 'short') || sameYear[0];
      }
      if (exact.every((item) => item.y && String(item.y) !== String(year))) return null;
    }

    return exact.find((item) => item.q !== 'video' && item.q !== 'short') || exact[0];
  }

  function lookupImdbId(title, year, onDone) {
    if (typeof GM_xmlhttpRequest !== 'function' || !title) return;

    const key = `${title.toLowerCase()}|${year}`;
    if (lookupCache.has(key)) {
      onDone(lookupCache.get(key));
      return;
    }
    if (lookupPending.has(key)) {
      lookupPending.get(key).push(onDone);
      return;
    }

    const callbacks = [onDone];
    lookupPending.set(key, callbacks);

    let finished = false;
    const finish = (imdbId) => {
      if (finished) return;
      finished = true;
      lookupPending.delete(key);
      if (imdbId) lookupCache.set(key, imdbId);
      for (const callback of callbacks) callback(imdbId);
    };

    try {
      GM_xmlhttpRequest({
        method: 'GET',
        url: `https://v3.sg.media-imdb.com/suggestion/x/${encodeURIComponent(title)}.json`,
        timeout: 8000,
        onload(response) {
          if (response.status !== 200) {
            finish(null);
            return;
          }

          let parsed;
          try {
            parsed = JSON.parse(response.responseText);
          } catch (_) {
            finish(null);
            return;
          }

          const hit = pickImdbCandidate(parsed?.d, title, year);
          finish(hit ? hit.id : null);
        },
        onerror() {
          finish(null);
        },
        ontimeout() {
          finish(null);
        },
      });
    } catch (_) {
      finish(null);
    }
  }

  // Куда вставлять кнопки:
  // - на Кинопоиске — компактной строкой под рядом с «Буду смотреть» и «...»;
  // - на Letterboxd — отдельной строкой под шапкой фильма;
  // - на IMDb — под заголовок.
  function mountPoint() {
    if (IS_KP) {
      const watch = [...document.querySelectorAll('button')].find((button) =>
        /^(Буду смотреть|Смотрю|Пересмотреть)$/.test((button.textContent || '').trim())
      );

      if (watch) {
        let row = watch.parentElement;
        while (row && row !== document.body && !getComputedStyle(row).display.includes('flex')) {
          row = row.parentElement;
        }
        if (row && row !== document.body) {
          while (
            row.parentElement &&
            row.parentElement !== document.body &&
            getComputedStyle(row.parentElement).display.includes('flex') &&
            getComputedStyle(row.parentElement).flexDirection.startsWith('row')
          ) {
            row = row.parentElement;
          }
          return { container: row, mode: 'bar-after' };
        }
      }

      const titleBlock = document.querySelector('h1')?.parentElement;
      return titleBlock ? { container: titleBlock, mode: 'bar-after' } : null;
    }

    if (IS_LB) {
      const masthead = document.querySelector('section.production-masthead, #featured-film-header');
      if (masthead) return { container: masthead, mode: 'bar-after' };

      const heading =
        document.querySelector('h1.headline-1, h1.primaryname, main h1') ||
        document.querySelector('h1');
      return heading ? { container: heading, mode: 'bar-after' } : null;
    }

    const heading =
      document.querySelector('h1[data-testid="hero__pageTitle"]') ||
      document.querySelector('h1');
    return heading ? { container: heading, mode: 'after' } : null;
  }

  function imdbSearchInfo() {
    const heading =
      document.querySelector('h1[data-testid="hero__pageTitle"]') ||
      document.querySelector('h1');
    const title = heading
      ? heading.textContent.replace(/\s*\(\d{4}\)\s*$/, '').replace(/\s+/g, ' ').trim()
      : '';
    const year = yearOf(
      document.querySelector('a[href*="releaseinfo"]')?.textContent,
      document.title
    );

    const media =
      jsonLdBlocks().find(
        (block) => block && (block['@type'] === 'Movie' || block['@type'] === 'TVSeries')
      ) || {};
    const isSeries = jsonLdBlocks().some((block) => block && block['@type'] === 'TVSeries');

    let domOriginal = '';
    if (heading?.parentElement) {
      for (const child of heading.parentElement.children) {
        if (child === heading || child.tagName === 'UL') continue;
        const txt = (child.textContent || '').replace(/\s+/g, ' ').trim();
        const m = txt.match(/^(?:Original title|Оригинальное название)\s*:\s*(.+)$/i);
        if (m) {
          domOriginal = m[1].trim();
          break;
        }
      }
    }

    const titles = [];
    for (const candidate of [title, domOriginal, media.name, media.alternateName]) {
      const clean = String(candidate || '').replace(/\s+/g, ' ').trim();
      if (clean && !titles.includes(clean)) titles.push(clean);
    }

    const originalTitle =
      domOriginal ||
      (media.name && media.name !== title ? String(media.name).trim() : '') ||
      (media.alternateName && media.alternateName !== title ? String(media.alternateName).trim() : '');

    // Если IMDb локализован (h1 на русском, а оригинал на латинице),
    // для kp_query надёжнее сначала искать по оригиналу.
    const preferOriginal =
      Boolean(originalTitle) &&
      /[а-яё]/i.test(title) &&
      !/[а-яё]/i.test(originalTitle);

    const primaryTitle = preferOriginal ? originalTitle : title;
    const fallbackTitle = preferOriginal ? title : originalTitle;

    return {
      title: primaryTitle || title,
      titles,
      year,
      query: [primaryTitle || title, year].filter(Boolean).join(' '),
      altQuery:
        fallbackTitle && fallbackTitle !== (primaryTitle || title)
          ? [fallbackTitle, year].filter(Boolean).join(' ')
          : '',
      imdbId: imdbIdFromLocation(),
      isSeries,
    };
  }

  function letterboxdInfo() {
    const movie = jsonLdBlocks().find((block) => block && block['@type'] === 'Movie') || {};
    const heading =
      document.querySelector('h1.headline-1 .name') ||
      document.querySelector(
        'h1.headline-1, h1.primaryname, #featured-film-header h1, section.production-masthead h1, main h1'
      ) ||
      document.querySelector('h1');
    const headingText = (heading?.textContent || '').replace(/\s+/g, ' ').trim();
    const docTitle = document.title.replace(/^\u200e+/, '').trim();
    const releaseDate =
      Array.isArray(movie.releasedEvent) && movie.releasedEvent[0]
        ? movie.releasedEvent[0].startDate
        : '';
    const year = yearOf(
      releaseDate,
      movie.datePublished,
      document.querySelector('a[href^="/films/year/"]')?.textContent,
      docTitle
    );
    const title = (
      movie.name ||
      headingText.replace(/\s*\(\d{4}\)\s*$/, '') ||
      docTitle.replace(/\s*\(\d{4}\).*$/, '')
    ).trim();

    return {
      title,
      titles: title ? [title] : [],
      year,
      query: [title, year].filter(Boolean).join(' '),
      altQuery: '',
      imdbId: letterboxdImdbId(),
      isSeries: false,
    };
  }

  function searchInfo() {
    return IS_LB ? letterboxdInfo() : imdbSearchInfo();
  }

  // Link source priority: fuzzy search results must not overwrite direct
  // links or authoritative Wikidata matches, while direct links may replace
  // fuzzy results that arrived earlier.
  const LINK_SOURCE_RANK = { search: 0, wikidata: 2, direct: 3 };

  function applyLink(button, href, source) {
    if (!button?.isConnected || !href) return false;

    const currentSource = button.dataset.source || 'search';
    const currentRank = LINK_SOURCE_RANK[currentSource] ?? 0;
    const nextRank = LINK_SOURCE_RANK[source] ?? 0;
    if (nextRank < currentRank) return false;

    button.href = href;
    button.dataset.source = source;
    if (source === 'direct' || source === 'wikidata') button.dataset.exact = '1';
    return true;
  }

  function kinopoiskTarget() {
    const info = searchInfo();
    if (!info.query && !info.imdbId) return null;

    return {
      id: KP_BTN_ID,
      href: `https://www.kinopoisk.ru/index.php?kp_query=${enc(info.query || info.imdbId)}`,
      source: 'search',
      label: 'Кинопоиск ↗',
      title: 'Открыть на Кинопоиске',
      bg: '#ff5500',
      fg: '#ffffff',
      refine(button) {
        const directHref = IS_LB ? null : imdbKinopoiskHref();
        if (directHref) {
          applyLink(button, directHref, 'direct');
          return;
        }

        resolveKinopoiskFilm(info, (resolvedHref, authoritative) => {
          if (!button.isConnected || !resolvedHref) return;
          applyLink(button, resolvedHref, authoritative ? 'wikidata' : 'search');
        });
      },
    };
  }

  function imdbTarget() {
    if (IS_LB) {
      const directHref = letterboxdImdbHref();
      const info = letterboxdInfo();
      const searchHref = imdbSearchHref(info.title, info.year);
      if (!directHref && !searchHref) return null;

      return {
        id: IMDB_BTN_ID,
        href: directHref || searchHref,
        label: 'IMDb ↗',
        title: 'Открыть на IMDb',
        bg: '#f5c518',
        fg: '#000000',
        source: directHref ? 'direct' : 'search',
        exact: Boolean(directHref),
        refine(button) {
          if (directHref || !info.title) return;

          lookupImdbId(info.title, info.year, (imdbId) => {
            if (!button.isConnected || !imdbId) return;
            if (button.dataset.exact === '1') return;
            button.href = `https://www.imdb.com/title/${imdbId}/`;
            button.dataset.exact = '1';
          });
        },
      };
    }

    const info = kinopoiskInfo();
    const searchHref = imdbSearchHref(info.originalTitle || info.ruTitle, info.year);
    if (!searchHref) return null;

    return {
      id: IMDB_BTN_ID,
      href: searchHref,
      label: 'IMDb ↗',
      title: 'Открыть на IMDb',
      bg: '#f5c518',
      fg: '#000000',
      refine(button) {
        if (!info.originalTitle) return;

        lookupImdbId(info.originalTitle, info.year, (imdbId) => {
          if (!button.isConnected || !imdbId) return;
          button.href = `https://www.imdb.com/title/${imdbId}/`;
          button.dataset.exact = '1';
        });
      },
    };
  }

  function letterboxdTarget() {
    if (IS_KP) {
      const info = kinopoiskInfo();
      const searchHref = letterboxdSearchHref(info.originalTitle || info.ruTitle, info.year);
      if (!searchHref) return null;

      return {
        id: LB_BTN_ID,
        href: searchHref,
        label: 'Letterboxd ↗',
        title: 'Открыть на Letterboxd',
        bg: '#40bcf4',
        fg: '#000000',
        refine(button) {
          if (!info.originalTitle) return;

          lookupImdbId(info.originalTitle, info.year, (imdbId) => {
            if (!button.isConnected || !imdbId) return;

            button.href = `https://letterboxd.com/imdb/${imdbId}/`;
            resolveLetterboxdFilm(imdbId, (result) => {
              if (!button.isConnected || !result) return;
              if (result.url) {
                button.href = result.url;
                button.dataset.exact = '1';
              } else if (result.notFound) {
                button.href = searchHref;
              }
            });
          });
        },
      };
    }

    const imdbId = imdbIdFromLocation();
    const info = imdbSearchInfo();
    const searchHref = letterboxdSearchHref(info.title, info.year);
    if (!imdbId && !searchHref) return null;

    return {
      id: LB_BTN_ID,
      href: imdbId ? `https://letterboxd.com/imdb/${imdbId}/` : searchHref,
      label: 'Letterboxd ↗',
      title: 'Открыть на Letterboxd',
      bg: '#40bcf4',
      fg: '#000000',
      refine(button) {
        if (!imdbId) return;

        resolveLetterboxdFilm(imdbId, (result) => {
          if (!button.isConnected || !result) return;
          if (result.url) {
            button.href = result.url;
            button.dataset.exact = '1';
          } else if (result.notFound && searchHref) {
            button.href = searchHref;
          }
        });
      },
    };
  }

  // "Watch online": link to kinokino.win only for /film|series/<id>/ cards.
  // Until the ID is resolved, the button points to Kinopoisk search instead.
  function watchTarget() {
    if (IS_KP) {
      const href = toKinokino(
        `https://www.kinopoisk.ru${location.pathname.replace(/\/?$/, '/')}`
      );
      if (!href) return null;

      return {
        id: WATCH_BTN_ID,
        href,
        source: 'direct',
        label: 'Смотреть онлайн',
        title: 'Смотреть на kinokino.win',
        bg: '#0f9d58',
        fg: '#ffffff',
      };
    }

    const info = searchInfo();
    const directHref = IS_LB ? null : imdbKinopoiskHref();
    const directWatchHref = directHref ? toKinokino(directHref) : null;
    const searchHref =
      info.query || info.imdbId
        ? `https://www.kinopoisk.ru/index.php?kp_query=${enc(info.query || info.imdbId)}`
        : null;
    const href = directWatchHref || searchHref;
    if (!href) return null;

    return {
      id: WATCH_BTN_ID,
      href,
      source: directWatchHref ? 'direct' : 'search',
      exact: Boolean(directWatchHref),
      label: 'Смотреть онлайн',
      title: 'Смотреть на kinokino.win',
      bg: '#0f9d58',
      fg: '#ffffff',
      refine(button) {
        if (directWatchHref) return;

        resolveKinopoiskFilm(info, (resolvedHref, authoritative) => {
          if (!button.isConnected || !resolvedHref) return;

          const watchHref = toKinokino(resolvedHref);
          if (watchHref) applyLink(button, watchHref, authoritative ? 'wikidata' : 'search');
        });
      },
    };
  }

  // «Скачать»: поиск фильма на RuTracker по названию и году. На Кинопоиске
  // берём русское название, на IMDb — то, что видно в заголовке страницы:
  // в рутрекерных раздачах название обычно идёт первым.
  function rutrackerQuery() {
    if (IS_KP) {
      const info = kinopoiskInfo();
      return [info.ruTitle, info.year].filter(Boolean).join(' ');
    }

    const info = searchInfo();
    const title = (info.titles && info.titles[0]) || info.title;
    return [title, info.year].filter(Boolean).join(' ');
  }

  function rutrackerTarget() {
    const query = rutrackerQuery();
    if (!query) return null;

    return {
      id: RT_BTN_ID,
      href: `https://rutracker.org/forum/tracker.php?nm=${enc(query)}`,
      label: 'RuTracker ↗',
      title: 'Искать на RuTracker',
      bg: '#2a3d52',
      fg: '#ffffff',
    };
  }

  // Если IMDb или Letterboxd подгрузили прямую ссылку позже, заменяем поисковый
  // адрес на точную страницу.
  function upgradeTargets() {
    if (IS_KP) return;

    if (IS_LB) {
      const directImdb = letterboxdImdbHref();
      const imdbBtn = document.getElementById(IMDB_BTN_ID);
      if (directImdb && imdbBtn?.isConnected) {
        applyLink(imdbBtn, directImdb, 'direct');
      }

      const imdbId = letterboxdImdbId();
      const watchBtn = document.getElementById(WATCH_BTN_ID);
      const kpBtn = document.getElementById(KP_BTN_ID);
      const canUpgrade = (button) =>
        Boolean(button?.isConnected) &&
        (button.dataset.source || 'search') !== 'direct' &&
        button.dataset.source !== 'wikidata';

      if (
        imdbId &&
        watchBtn?.isConnected &&
        watchBtn.dataset.wd !== '1' &&
        (canUpgrade(watchBtn) || canUpgrade(kpBtn))
      ) {
        watchBtn.dataset.wd = '1';
        resolveKinopoiskByWikidata(imdbId, false, (resolvedHref) => {
          if (!resolvedHref) return;
          const kpBtnNow = document.getElementById(KP_BTN_ID);
          applyLink(kpBtnNow, resolvedHref, 'wikidata');
          const watchBtnNow = document.getElementById(WATCH_BTN_ID);
          if (!watchBtnNow?.isConnected) return;
          const watchHref = toKinokino(resolvedHref);
          if (watchHref) applyLink(watchBtnNow, watchHref, 'wikidata');
        });
      }
      return;
    }

    const kpDirect = imdbKinopoiskHref();
    if (!kpDirect) return;

    const kpBtn = document.getElementById(KP_BTN_ID);
    applyLink(kpBtn, kpDirect, 'direct');

    const watchBtn = document.getElementById(WATCH_BTN_ID);
    if (watchBtn?.isConnected) {
      const href = toKinokino(kpDirect);
      if (href) applyLink(watchBtn, href, 'direct');
    }
  }

  function buildTargets() {
    const targets = [];

    if (IS_KP) {
      const imdb = imdbTarget();
      const lb = letterboxdTarget();
      if (imdb) targets.push(imdb);
      if (lb) targets.push(lb);
    } else if (IS_LB) {
      const imdb = imdbTarget();
      const kp = kinopoiskTarget();
      if (imdb) targets.push(imdb);
      if (kp) targets.push(kp);
    } else {
      const kp = kinopoiskTarget();
      const lb = letterboxdTarget();
      if (kp) targets.push(kp);
      if (lb) targets.push(lb);
    }

    const watch = watchTarget();
    if (watch) targets.push(watch);

    const rutracker = rutrackerTarget();
    if (rutracker) targets.push(rutracker);

    return targets;
  }

  function clearRendered() {
    document.getElementById(BAR_ID)?.remove();
    for (const id of ALL_BTN_IDS) {
      document.getElementById(id)?.remove();
    }
  }

  function render() {
    if (!isSupportedPage()) {
      clearRendered();
      return;
    }

    const targets = buildTargets();
    if (targets.length === 0) return;

    const alreadyRendered = targets.every((target) => {
      const el = document.getElementById(target.id);
      return el?.isConnected && el.dataset.path === location.pathname;
    });

    if (alreadyRendered) {
      upgradeTargets();
      return;
    }

    const mount = mountPoint();
    if (!mount) return;

    clearRendered();

    const isBar = mount.mode === 'bar-after';
    const size = isBar
      ? 'padding:8px 16px;border-radius:10px'
      : 'padding:8px 16px;border-radius:10px;margin:12px 8px 0 0';

    let bar = null;
    if (isBar) {
      bar = document.createElement('div');
      bar.id = BAR_ID;
      bar.style.cssText = IS_KP
        ? 'display:flex;flex-wrap:wrap;gap:8px;margin:12px 0 12px;clear:both'
        : 'display:flex;flex-wrap:wrap;gap:8px;margin:12px 0 16px;clear:both;position:relative;z-index:2';
      mount.container.insertAdjacentElement('afterend', bar);
    }

    let previous = null;
    for (const target of targets) {
      const button = document.createElement('a');
      button.id = target.id;
      button.href = target.href;
      button.target = '_blank';
      button.rel = 'noopener noreferrer';
      button.textContent = target.label;
      button.title = target.title;
      button.dataset.path = location.pathname;
      button.dataset.source = target.source || 'search';
      if (target.exact) button.dataset.exact = '1';
      button.style.cssText = `${BASE_CSS.join(';')};${size};background:${target.bg};color:${target.fg}`;

      if (isBar) {
        bar.appendChild(button);
      } else {
        (previous || mount.container).insertAdjacentElement('afterend', button);
        previous = button;
      }

      target.refine?.(button);
    }
  }

  let scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      render();
    }, 150);
  }

  render();
  new MutationObserver(() => {
    domVersion += 1;
    schedule();
  }).observe(document.body, { childList: true, subtree: true });
})();