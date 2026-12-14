// ==UserScript==
// @name         StoryGraph → Флибуста / Z-Library
// @namespace    https://github.com/ripxsip/web-userscripts
// @version      1.0.0
// @downloadURL  https://raw.githubusercontent.com/ripxsip/web-userscripts/main/storygraph-download.user.js
// @updateURL    https://raw.githubusercontent.com/ripxsip/web-userscripts/main/storygraph-download.user.js
// @description  Adds download buttons to a StoryGraph book page: the Russian edition on Flibusta (the Russian title is found automatically) and the English one on Z-Library.
// @author       ripxsip
// @match        https://app.thestorygraph.com/books/*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=flibusta.is
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      flibusta.is
// @connect      ru.wikipedia.org
// @connect      translate.googleapis.com
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  const PANEL_ID = 'sg-dl';
  const FLIB_BTN_ID = 'sg-dl-flib';
  const ZLIB_BTN_ID = 'sg-dl-zlib';
  const LINE_ID = 'sg-dl-line';

  const FLIB = 'https://flibusta.is';
  const WIKI_API = 'https://ru.wikipedia.org/w/api.php';
  const GTX = 'https://translate.googleapis.com/translate_a/single';
  // Z-Library hands out per-account domains that rotate; this is the one that is
  // signed in. Change this single line when the domain moves.
  const ZLIB = 'https://z-library.sk';

  const CACHE_PREFIX = 'sgbooks1:';
  const FORMATS = ['fb2', 'epub', 'mobi', 'pdf', 'djvu'];
  // A book counts as "found" only above this score: below it the button falls
  // back to a plain Flibusta search rather than sending the user to a wrong book.
  const ACCEPT = 0.6;
  // A failed lookup is retried after a week: Flibusta is regularly 502-ing under
  // load, and one bad minute must not hide a book forever.
  const MANUAL_TTL = 7 * 24 * 60 * 60 * 1000;

  const ICON =
    '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" ' +
    'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
    'stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M12 3v12"></path><path d="m7 11 5 5 5-5"></path><path d="M4 20h16"></path>' +
    '</svg>';

  function cleanText(raw) {
    return String(raw || '')
      .replace(/\s*[™®©℗]\s*/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // ---------------------------------------------------------------- page data

  // StoryGraph renders the title block twice: one copy for the wide layout and
  // one for narrow screens, with a `hidden lg:block` wrapper on the first. Only
  // the visible copy carries what the user actually reads.
  function titleBlock() {
    const blocks = Array.prototype.slice.call(
      document.querySelectorAll('.book-title-author-and-series')
    );
    if (!blocks.length) return null;
    return (
      blocks.filter(function (block) {
        return block.offsetParent !== null;
      })[0] || blocks[0]
    );
  }

  // A StoryGraph book page describes one edition: the English title it shows and
  // the ISBN/format/language of that edition in the hidden edition panel.
  function pageBook() {
    const uuidMatch = (location.pathname || '').match(/\/books\/([0-9a-f-]{36})/);
    const block = titleBlock();
    const titleNode = (block && block.querySelector('h3')) || document.querySelector('h3');
    const authorLink = (block && block.querySelector('a[href^="/authors/"]')) ||
      document.querySelector('a[href^="/authors/"]');
    const info = document.querySelector('.edition-info');
    const infoText = info ? info.textContent : '';
    const isbn = infoText.match(/ISBN\/UID:\s*([0-9][0-9Xx-]{8,20})/);
    const language = infoText.match(/Language:\s*([A-Za-zА-Яа-яёЁ ]+)/);

    return {
      uuid: uuidMatch ? uuidMatch[1] : '',
      title: cleanText(titleNode && titleNode.textContent),
      author: cleanText(authorLink && authorLink.textContent),
      isbn: isbn ? isbn[1].trim() : '',
      language: language ? language[1].trim() : '',
    };
  }

  // "The Name of the Wind (the Kingkiller Chronicle( Day One))[Hardcover]" has to
  // become a title a search box accepts.
  function plainTitle(raw) {
    let value = String(raw || '');
    let previous;
    do {
      previous = value;
      value = value.replace(/\s*[([][^()[\]]*[)\]]/g, ' ');
    } while (value !== previous);
    return cleanText(value.replace(/\s*[-–—:,]\s*$/, ''));
  }

  function normTitle(raw) {
    return String(raw || '')
      .replace(/\[[^\]]*\]/g, ' ')
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/[^0-9a-zа-я]+/g, ' ')
      .trim();
  }

  // Token overlap, not edit distance: «Имя ветра» vs «Имя ветра [litres]» has to
  // score 1.0, while a translator's different wording scores 0 and is caught by
  // the author-page fallback instead.
  function similarity(a, b) {
    const left = new Set(normTitle(a).split(' ').filter(Boolean));
    const right = new Set(normTitle(b).split(' ').filter(Boolean));
    if (!left.size || !right.size) return 0;
    let shared = 0;
    left.forEach(function (token) {
      if (right.has(token)) shared += 1;
    });
    return shared / Math.max(left.size, right.size);
  }

  // ---------------------------------------------------------------- transport

  function request(url, timeout) {
    return new Promise(function (resolve, reject) {
      GM_xmlhttpRequest({
        method: 'GET',
        url: url,
        timeout: timeout || 15000,
        onload: resolve,
        onerror: function () {
          reject(new Error('network'));
        },
        ontimeout: function () {
          reject(new Error('timeout'));
        },
      });
    });
  }

  function sleep(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  // Flibusta answers 502 under load, so a request is retried before the panel
  // admits it could not check. 4xx is our own bad query and is not retried.
  async function getText(url, timeout) {
    let last = null;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (attempt) await sleep(400 * attempt);
      try {
        const response = await request(url, timeout);
        if (response.status === 200) return response.responseText;
        last = new Error('HTTP ' + response.status);
        if (response.status < 500 && response.status !== 429) break;
      } catch (error) {
        last = error;
      }
    }
    throw last || new Error('request failed');
  }

  // Flibusta is a small server: its requests go through one queue with a gap.
  let flibQueue = Promise.resolve();

  function flibGet(url) {
    const run = flibQueue.then(function () {
      return getText(url).finally(function () {
        return sleep(250);
      });
    });
    flibQueue = run.catch(function () {});
    return run;
  }

  // ---------------------------------------------------------------- ru title

  function stripTags(raw) {
    return cleanText(String(raw || '').replace(/<[^>]+>/g, ''));
  }

  // One section of Flibusta's search page. Every heading ends where the next one
  // starts, otherwise author links leak into the book list.
  function section(html, marker, stops) {
    const start = html.indexOf(marker);
    if (start === -1) return '';
    let end = html.length;
    stops.forEach(function (stop) {
      const index = html.indexOf(stop, start + marker.length);
      if (index !== -1 && index < end) end = index;
    });
    return html.slice(start, end);
  }

  function parseSearch(html) {
    const books = [];
    const authors = [];

    const bookBlock = section(html, 'Найденные книги', [
      'Найденные писатели',
      'Найденные серии',
      'sidebar-right',
    ]);
    const bookRe = /<li><a href="\/b\/(\d+)">([\s\S]*?)<\/a>\s*-\s*<a href="\/a\/\d+">([\s\S]*?)<\/a>/g;
    let match;
    while ((match = bookRe.exec(bookBlock))) {
      books.push({ id: match[1], title: stripTags(match[2]), author: stripTags(match[3]) });
    }

    const authorBlock = section(html, 'Найденные писатели', [
      'Найденные книги',
      'Найденные серии',
      'sidebar-right',
    ]);
    const authorRe = /<a href="\/a\/(\d+)">([\s\S]*?)<\/a>/g;
    while ((match = authorRe.exec(authorBlock))) {
      const name = stripTags(match[2]);
      if (name) authors.push({ id: match[1], name: name });
    }

    return { books: books, authors: authors };
  }

  function parseAuthorBooks(html) {
    const books = [];
    const seen = {};
    const re = /<a href="\/b\/(\d+)">([\s\S]*?)<\/a>/g;
    let match;
    while ((match = re.exec(html))) {
      const title = stripTags(match[2]);
      if (!title || seen[match[1]]) continue;
      seen[match[1]] = true;
      books.push({ id: match[1], title: title, author: '' });
    }
    return books;
  }

  async function flibSearch(query) {
    const url = FLIB + '/booksearch?ask=' + encodeURIComponent(query) + '&chs=on&cha=on&chb=on';
    return parseSearch(await flibGet(url));
  }

  // Flibusta has no ISBN search (its advanced form knows title, author, series,
  // genre, size, year, format and language only) and does not index Latin author
  // names, so the Russian title has to be guessed and then verified.
  async function translate(text) {
    if (!text) return '';
    const url = GTX + '?client=gtx&sl=en&tl=ru&dt=t&q=' + encodeURIComponent(text);
    // Best-effort: a stalled translator must not hold the panel hostage.
    const data = JSON.parse(await getText(url, 8000));
    return (data[0] || [])
      .map(function (chunk) {
        return chunk[0];
      })
      .join('')
      .trim();
  }

  // Russian Wikipedia names most translated books after their Russian edition
  // ("The Name of the Wind" → «Имя ветра»), so its hits are candidates as well.
  async function wikiTitles(title) {
    const url =
      WIKI_API +
      '?action=query&format=json&list=search&srnamespace=0&srlimit=5&srsearch=' +
      encodeURIComponent('"' + title + '"');
    const data = JSON.parse(await getText(url, 8000));
    const hits = (data.query && data.query.search) || [];
    return hits
      .map(function (hit) {
        return cleanText(hit.title);
      })
      // "Ротфусс, Патрик" and "Сандерсон, Брендон" are author articles; the rest
      // of the noise (butterflies, paintings) dies when scored against Flibusta.
      .filter(function (name) {
        return name && !/^[А-ЯЁ][а-яё-]+,\s/.test(name) && !/\(\d{4}\)$/.test(name);
      });
  }

  function surname(name) {
    const parts = normTitle(name).split(' ').filter(Boolean);
    return parts.length ? parts[parts.length - 1] : '';
  }

  function authorMatches(bookAuthor, authorRu) {
    const target = surname(authorRu);
    if (!target || !bookAuthor) return false;
    return similarity(surname(bookAuthor), target) >= 0.6;
  }

  function pick(candidates, books, authorRu) {
    let best = null;

    books.forEach(function (book) {
      candidates.forEach(function (candidate) {
        const score = similarity(book.title, candidate.text);
        if (!score) return;
        // A Wikipedia title can be any article with that name, so it only counts
        // when the author agrees. A machine translation is trusted by itself: it
        // may word the official title differently but rarely names another book.
        if (candidate.strict && !authorMatches(book.author, authorRu)) return;
        // Uploads carry their own tags in brackets ("[litres]", "[2016]", "[худ. …]").
        // Between two equally named uploads the plain one is the better default.
        const tags = (String(book.title).match(/\[[^\]]*\]/g) || []).length;
        const total =
          score + (authorMatches(book.author, authorRu) ? 0.15 : 0) - tags * 0.03;
        if (!best || total > best.score) best = { book: book, score: total };
      });
    });

    return best;
  }

  async function resolveViaAuthor(candidates, authorRu) {
    if (!authorRu) return null;
    const found = await flibSearch(authorRu);
    const ranked = found.authors
      .map(function (author) {
        return { author: author, score: similarity(author.name, authorRu) };
      })
      .filter(function (entry) {
        return entry.score >= 0.5;
      })
      .sort(function (a, b) {
        return b.score - a.score;
      })
      .slice(0, 2);

    let best = null;
    for (const entry of ranked) {
      const books = parseAuthorBooks(await flibGet(FLIB + '/a/' + entry.author.id));
      const hit = pick(
        candidates.map(function (candidate) {
          // Titles taken from an author's own page need no author check at all.
          return { text: candidate.text, strict: false };
        }),
        books,
        authorRu
      );
      if (hit && (!best || hit.score > best.score)) best = hit;
    }
    return best;
  }

  // Formats are read off the book page: only it knows whether this upload has
  // epub or just fb2.
  async function bookFormats(id) {
    const html = await flibGet(FLIB + '/b/' + id);
    const formats = [];
    const re = /href="\/b\/\d+\/([a-z0-9]+)"/g;
    let match;
    while ((match = re.exec(html))) {
      const format = match[1];
      if (FORMATS.indexOf(format) !== -1 && formats.indexOf(format) === -1) formats.push(format);
    }
    return formats.sort(function (a, b) {
      return FORMATS.indexOf(a) - FORMATS.indexOf(b);
    });
  }

  // ---------------------------------------------------------------- cache

  function cacheRead(uuid) {
    if (!uuid) return null;
    try {
      const record = JSON.parse(GM_getValue(CACHE_PREFIX + uuid, 'null'));
      if (!record) return null;
      if (record.manual) {
        const age = Date.now() - (record.ts || 0);
        return age < MANUAL_TTL ? record : null;
      }
      return record.id ? record : null;
    } catch (error) {
      return null;
    }
  }

  function cacheWrite(uuid, record) {
    if (!uuid) return;
    record.ts = Date.now();
    try {
      GM_setValue(CACHE_PREFIX + uuid, JSON.stringify(record));
    } catch (error) {
      /* quota or private mode: the lookup just runs again next time */
    }
  }

  async function lookup(book) {
    const base = plainTitle(book.title);
    const candidates = [];

    function add(text, strict) {
      const value = cleanText(text);
      if (!value) return;
      if (candidates.some(function (item) { return normTitle(item.text) === normTitle(value); })) return;
      candidates.push({ text: value, strict: strict });
    }

    // An edition already published in Russian hands us the title for free.
    const russianEdition = /russian|русск/i.test(book.language);
    if (russianEdition) add(base, false);

    const [wiki, translated, authorRu] = await Promise.all([
      russianEdition ? Promise.resolve([]) : wikiTitles(base).catch(function () { return []; }),
      translate(base).catch(function () { return ''; }),
      translate(book.author).catch(function () { return ''; }),
    ]);

    wiki.slice(0, 2).forEach(function (title) {
      add(title, true);
    });
    add(translated, false);
    // "Дюна: Мессия Дюны" — the part before the colon is what Flibusta usually
    // stores as the title.
    const short = translated.split(/\s*[:–—]\s*/)[0];
    if (short && short !== translated) add(short, false);

    const pool = candidates.slice(0, 3);
    const books = [];
    let answered = false;
    for (const candidate of pool) {
      try {
        books.push.apply(books, (await flibSearch(candidate.text)).books);
        answered = true;
      } catch (error) {
        // Flibusta unreachable now: hammering it with the remaining candidates and
        // the author fallback only keeps the panel spinning for half a minute.
        if (!answered) break;
      }
    }

    if (!answered) {
      return {
        manual: true,
        query: (candidates[0] && candidates[0].text) || base,
        transient: true,
      };
    }

    let best = pick(pool, books, authorRu);
    if (!best || best.score < ACCEPT) {
      const viaAuthor = await resolveViaAuthor(pool, authorRu).catch(function () { return null; });
      if (viaAuthor) answered = true;
      if (viaAuthor && (!best || viaAuthor.score > best.score)) best = viaAuthor;
    }

    if (!best || best.score < ACCEPT) {
      // "Flibusta answered and has nothing" is a result worth remembering.
      // "Flibusta did not answer at all" is not: caching that would hide the book
      // for a week after one bad minute.
      return {
        manual: true,
        query: (candidates[0] && candidates[0].text) || base,
        transient: !answered,
      };
    }

    const formats = await bookFormats(best.book.id).catch(function () { return ['fb2']; });
    return {
      id: best.book.id,
      ru: best.book.title,
      author: best.book.author,
      formats: formats,
      score: Math.round(best.score * 100) / 100,
    };
  }

  // ---------------------------------------------------------------- rendering

  let activeUuid = '';
  let activeBook = null;
  let activeRecord = null;
  let pendingUuid = '';

  function addStyle() {
    if (document.getElementById(PANEL_ID + '-style')) return;

    const style = document.createElement('style');
    style.id = PANEL_ID + '-style';
    style.textContent =
      '#' + PANEL_ID + '{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:10px 0 2px;}' +
      '#' + PANEL_ID + ' a.sg-dl-btn{display:inline-flex;align-items:center;gap:5px;padding:4px 10px;' +
      'border-radius:6px;font-size:13px;line-height:1.4;text-decoration:none;' +
      'border:1px solid rgba(127,127,127,.35);background:#1c7c54;color:#fff;}' +
      '#' + PANEL_ID + ' a.sg-dl-btn:hover{background:#229263;}' +
      '#' + PANEL_ID + ' a.sg-dl-btn.sg-dl-zlib{background:#3b4a8c;}' +
      '#' + PANEL_ID + ' a.sg-dl-btn.sg-dl-zlib:hover{background:#46579f;}' +
      '#' + PANEL_ID + ' a.sg-dl-btn.sg-dl-pending{background:transparent;color:inherit;' +
      'border-style:dashed;opacity:.55;cursor:default;}' +
      '#' + PANEL_ID + ' a.sg-dl-btn svg{flex:none;}' +
      '#' + LINE_ID + '{font-size:12px;line-height:1.5;opacity:.85;}' +
      '#' + LINE_ID + ' a{text-decoration:underline;margin-left:2px;}';
    document.head.appendChild(style);
  }

  function panelHost() {
    const block = titleBlock();
    if (block) return { node: block, append: true };

    const heading = document.querySelector('h3');
    if (heading && heading.parentNode) return { node: heading, append: false };
    return null;
  }

  function flibSearchUrl(query) {
    return FLIB + '/booksearch?ask=' + encodeURIComponent(query) + '&chs=on&cha=on&chb=on';
  }

  function zlibUrl(book) {
    const query = [plainTitle(book.title), book.author].filter(Boolean).join(' ');
    return ZLIB + '/s/' + encodeURIComponent(query);
  }

  function makeButton(id, label, href, extraClass) {
    const link = document.createElement('a');
    link.id = id;
    link.className = 'sg-dl-btn' + (extraClass ? ' ' + extraClass : '');
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.innerHTML = ICON + '<span>' + label + '</span>';
    if (href) link.href = href;
    return link;
  }

  function setButton(button, label, href, pending) {
    const span = button.querySelector('span');
    if (span && span.textContent !== label) span.textContent = label;
    if (href) {
      if (button.getAttribute('href') !== href) button.href = href;
    } else {
      button.removeAttribute('href');
    }
    button.classList.toggle('sg-dl-pending', !!pending);
  }

  function ensurePanel(book) {
    const host = panelHost();
    let panel = document.getElementById(PANEL_ID);

    if (panel) {
      // The page swaps between the narrow and wide copies of the title block on
      // resize; the panel has to follow the copy that is currently visible.
      if (host) {
        const misplaced = host.append
          ? panel.parentNode !== host.node
          : panel.previousElementSibling !== host.node;
        if (misplaced) {
          if (host.append) host.node.appendChild(panel);
          else host.node.insertAdjacentElement('afterend', panel);
        }
      }
      return panel;
    }

    if (!host) return null;

    addStyle();
    panel = document.createElement('div');
    panel.id = PANEL_ID;
    panel.appendChild(makeButton(FLIB_BTN_ID, 'Флибуста', '', 'sg-dl-pending'));
    panel.appendChild(makeButton(ZLIB_BTN_ID, 'Z-Library', zlibUrl(book), 'sg-dl-zlib'));

    const line = document.createElement('span');
    line.id = LINE_ID;
    panel.appendChild(line);

    if (host.append) host.node.appendChild(panel);
    else host.node.insertAdjacentElement('afterend', panel);
    return panel;
  }

  // Formats are the point of the whole lookup: one click straight to fb2/epub/mobi
  // instead of a search page with twenty same-named uploads.
  function renderLine(record) {
    const line = document.getElementById(LINE_ID);
    if (!line) return;

    line.textContent = '';
    if (!record) return;

    if (record.manual) {
      const link = document.createElement('a');
      link.href = flibSearchUrl(record.query);
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'не нашёл — искать «' + record.query + '»';
      line.appendChild(link);
      return;
    }

    const title = document.createElement('span');
    title.textContent = '«' + record.ru + '»';
    title.title = record.author ? 'Флибуста: ' + record.ru + ' — ' + record.author : record.ru;
    line.appendChild(title);

    (record.formats || []).forEach(function (format) {
      const separator = document.createElement('span');
      separator.textContent = ' · ';
      line.appendChild(separator);

      const link = document.createElement('a');
      link.href = FLIB + '/b/' + record.id + '/' + format;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = format;
      link.title = 'Скачать ' + format.toUpperCase() + ' — ' + record.ru;
      line.appendChild(link);
    });
  }

  function renderRecord(book, record) {
    const panel = ensurePanel(book);
    if (!panel) return;

    const flib = document.getElementById(FLIB_BTN_ID);
    if (flib) {
      if (record && record.id) {
        setButton(flib, 'Флибуста', FLIB + '/b/' + record.id, false);
        flib.title = 'Открыть «' + record.ru + '» на Флибусте';
      } else if (record && record.manual) {
        setButton(flib, 'Флибуста — искать', flibSearchUrl(record.query), false);
        flib.title = 'Русское название не найдено, открыть поиск по «' + record.query + '»';
      }
    }
    renderLine(record);
  }

  function renderPending(book) {
    const panel = ensurePanel(book);
    if (!panel) return;

    const flib = document.getElementById(FLIB_BTN_ID);
    if (flib && !flib.getAttribute('href')) setButton(flib, 'Флибуста…', '', true);

    const line = document.getElementById(LINE_ID);
    if (line && !line.textContent) line.textContent = 'ищу русское издание…';
  }

  // ---------------------------------------------------------------- page glue

  async function ensure() {
    const book = pageBook();
    if (!book.title) return;

    const panel = ensurePanel(book);
    if (!panel) return;

    const zlib = document.getElementById(ZLIB_BTN_ID);
    if (zlib) {
      const href = zlibUrl(book);
      if (zlib.getAttribute('href') !== href) zlib.href = href;
      zlib.title =
        'Искать «' + plainTitle(book.title) + '» на Z-Library' +
        (book.isbn ? ' · ISBN ' + book.isbn : '');
    }

    // The page at this URL ever shows one book, so a second run is a repaint of
    // the known state, never a second lookup.
    if (book.uuid !== activeUuid) {
      activeUuid = book.uuid;
      activeBook = book;
      activeRecord = cacheRead(book.uuid);
    }

    if (activeRecord) {
      renderRecord(book, activeRecord);
      return;
    }

    renderPending(book);
    if (pendingUuid === book.uuid || !book.uuid) {
      if (!book.uuid) renderRecord(book, { manual: true, query: plainTitle(book.title) });
      return;
    }

    pendingUuid = book.uuid;
    const record = await lookup(book);
    if (pendingUuid === book.uuid) pendingUuid = '';
    if (book.uuid !== activeUuid) return; // navigated to another book meanwhile

    activeRecord = record;
    if (record && !record.transient) cacheWrite(book.uuid, record);
    renderRecord(book, record || { manual: true, query: plainTitle(book.title) });
  }

  ensure();

  // StoryGraph re-renders parts of the header (Turbo navigation, resize), so put
  // the panel back whenever it disappears. A timer, not requestAnimationFrame:
  // rAF is frozen in a background tab, and a book opened in a background tab would
  // otherwise stay without buttons until it gets focus.
  let scheduled = false;
  new MutationObserver(function () {
    if (scheduled) return;
    scheduled = true;
    setTimeout(function () {
      scheduled = false;
      ensure();
    }, 50);
  }).observe(document.body, { childList: true, subtree: true });

  document.addEventListener('turbo:load', function () {
    activeUuid = '';
    activeRecord = null;
    ensure();
  });
})();
