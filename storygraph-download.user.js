// ==UserScript==
// @name         StoryGraph → Флибуста / Z-Library
// @namespace    https://github.com/ripxsip/web-userscripts
// @version      1.0.1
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

  const CACHE_PREFIX = 'sgbooks2:';
  const FORMATS = ['fb2', 'epub', 'mobi', 'pdf', 'djvu'];
  // A book counts as "found" only above this score: below it the button falls
  // back to a plain Flibusta search rather than sending the user to a wrong book.
  const ACCEPT = 0.6;
  // A failed lookup is retried after a week: Flibusta is regularly 502-ing under
  // load, and one bad minute must not hide a book forever.
  const MANUAL_TTL = 7 * 24 * 60 * 60 * 1000;
  // Flibusta is regularly slow or 502-ing: bounded requests and one overall
  // deadline keep the panel from spinning for minutes.
  const FLIB_TIMEOUT = 8000;
  const LOOKUP_TIMEOUT = 30000;
  const AUTHOR_ACCEPT = 0.7;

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

  function cancelledError() {
    const error = new Error('cancelled');
    error.cancelled = true;
    return error;
  }

  function createRun() {
    return {
      deadline: Date.now() + LOOKUP_TIMEOUT,
      cancelled: false,
      aborts: new Set(),
    };
  }

  function cancelRun(run) {
    if (!run) return;
    run.cancelled = true;
    run.aborts.forEach(function (handle) {
      try {
        if (handle && typeof handle.abort === 'function') handle.abort();
      } catch (error) {
        /* the request is already gone */
      }
    });
    run.aborts.clear();
  }

  function request(url, timeout, run) {
    return new Promise(function (resolve, reject) {
      if (run && run.cancelled) {
        reject(cancelledError());
        return;
      }
      let limit = timeout || 15000;
      if (run) {
        const remaining = run.deadline - Date.now();
        if (remaining <= 0) {
          reject(new Error('timeout'));
          return;
        }
        limit = Math.min(limit, remaining);
      }
      let settled = false;
      let handle = null;
      function settle(fn, value) {
        if (settled) return;
        settled = true;
        if (handle && run) run.aborts.delete(handle);
        fn(value);
      }
      handle = GM_xmlhttpRequest({
        method: 'GET',
        url: url,
        timeout: limit,
        onload: function (response) {
          settle(resolve, response);
        },
        onerror: function () {
          settle(reject, new Error('network'));
        },
        ontimeout: function () {
          settle(reject, new Error('timeout'));
        },
        onabort: function () {
          settle(reject, run && run.cancelled ? cancelledError() : new Error('aborted'));
        },
      });
      if (run && handle) {
        if (run.cancelled) {
          try {
            handle.abort();
          } catch (error) {
            /* already aborted */
          }
          settle(reject, cancelledError());
        } else {
          run.aborts.add(handle);
        }
      }
    });
  }

  function sleep(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  // Flibusta answers 502 under load, so a request is retried before the panel
  // admits it could not check. 4xx is our own bad query and is not retried.
  async function getText(url, timeout, options) {
    const opts = options || {};
    const attempts = opts.attempts || 3;
    const run = opts.run || null;
    let last = null;

    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (run && run.cancelled) throw cancelledError();
      if (attempt) {
        if (run && run.deadline <= Date.now()) {
          last = new Error('timeout');
          break;
        }
        await sleep(400 * attempt);
      }
      if (run && run.cancelled) throw cancelledError();
      try {
        const response = await request(url, timeout, run);
        if (response.status === 200) return response.responseText;
        last = new Error('HTTP ' + response.status);
        if (response.status < 500 && response.status !== 429) break;
      } catch (error) {
        if (error && error.cancelled) throw error;
        last = error;
      }
    }
    throw last || new Error('request failed');
  }

  // Flibusta is a small server: its requests go through one queue with a gap.
  let flibQueue = Promise.resolve();

  function flibGet(url, run) {
    const queued = flibQueue.then(function () {
      if (run && run.cancelled) throw cancelledError();
      return getText(url, FLIB_TIMEOUT, { attempts: 2, run: run }).finally(function () {
        return run && run.cancelled ? undefined : sleep(250);
      });
    });
    flibQueue = queued.catch(function () {});
    return queued;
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

  function looksLikeRussianTitle(title) {
    const value = String(title || '');
    if (/[іїєґІЇЄҐ]/.test(value)) return false;
    return /[а-яА-ЯёЁ]/.test(value);
  }

  function parseAuthorBooks(html, authorName) {
    const books = [];
    const seen = {};

    function push(id, title) {
      if (!title || seen[id] || !looksLikeRussianTitle(title)) return;
      seen[id] = true;
      books.push({ id: id, title: title, author: authorName || '' });
    }

    // The main content ends before the impressions/comments and the sidebar.
    const scoped = section(html, '<div id="main"', ['id="sidebar-right"']) || html;

    // Author pages mark every real book with a selection checkbox; this skips
    // links from comments, sidebar and biography.
    const re = /name="bchk(\d+)"[^>]*>[\s\S]{0,1000}?<a href="\/b\/\1">([\s\S]*?)<\/a>/g;
    let match;
    while ((match = re.exec(scoped))) {
      push(match[1], stripTags(match[2]));
    }

    if (!books.length) {
      // Fallback for pages without checkboxes: use the book form, otherwise the
      // main content cut before the impressions and the right sidebar.
      let text = scoped;
      const forms = text.match(/<form\b[\s\S]*?<\/form>/gi) || [];
      let bookForm = '';
      for (let i = 0; i < forms.length; i += 1) {
        if (/action=["']\/a\/\d+/i.test(forms[i]) && /href=["']\/b\/\d+/i.test(forms[i])) {
          bookForm = forms[i];
          break;
        }
      }
      if (bookForm) {
        text = bookForm;
      } else {
        const impressions = text.search(/<h3[^>]*>[\s\S]{0,400}?Впечатления/);
        if (impressions !== -1) text = text.slice(0, impressions);
        const comments = text.indexOf('class="container_');
        if (comments !== -1) text = text.slice(0, comments);
      }
      const linkRe = /<a href="\/b\/(\d+)">([\s\S]*?)<\/a>/g;
      while ((match = linkRe.exec(text))) {
        push(match[1], stripTags(match[2]));
      }
    }
    return books;
  }

  async function flibSearch(query, run) {
    const url = FLIB + '/booksearch?ask=' + encodeURIComponent(query) + '&chs=on&cha=on&chb=on';
    return parseSearch(await flibGet(url, run));
  }

  // Flibusta has no ISBN search (its advanced form knows title, author, series,
  // genre, size, year, format and language only) and does not index Latin author
  // names, so the Russian title has to be guessed and then verified.
  async function translate(text, run) {
    if (!text) return '';
    const url = GTX + '?client=gtx&sl=en&tl=ru&dt=t&q=' + encodeURIComponent(text);
    // Best-effort: a stalled translator must not hold the panel hostage.
    const data = JSON.parse(await getText(url, 8000, { attempts: 2, run: run }));
    return (data[0] || [])
      .map(function (chunk) {
        return chunk[0];
      })
      .join('')
      .trim();
  }

  // Russian Wikipedia names most translated books after their Russian edition
  // ("The Name of the Wind" → «Имя ветра»), so its hits are candidates as well.
  async function wikiTitles(title, run) {
    const url =
      WIKI_API +
      '?action=query&format=json&list=search&srnamespace=0&srlimit=5&srsearch=' +
      encodeURIComponent('"' + title + '"');
    const data = JSON.parse(await getText(url, 8000, { attempts: 2, run: run }));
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

  // Prefer Cyrillic Wikipedia hits and titles that match the translated one, so
  // Latin noise like "Emperor: Battle for Dune" never takes a candidate slot.
  function rankWikiHits(hits, reference) {
    const refNorm = normTitle(String(reference || '').replace(/\s*\([^)]*\)\s*$/, ''));
    return hits
      .filter(function (name) {
        return /[а-яё]/i.test(name);
      })
      .map(function (name, index) {
        const plain = String(name).replace(/\s*\([^)]*\)\s*$/, '');
        let score = 0;
        if (refNorm && normTitle(plain) === refNorm) score = 2;
        else if (refNorm) score = similarity(plain, reference);
        return { name: name, index: index, score: score };
      })
      .sort(function (a, b) {
        return b.score - a.score || a.index - b.index;
      })
      .map(function (entry) {
        return entry.name;
      });
  }

  const NAME_PARTICLES = [
    'ле', 'ла', 'де', 'ди', 'да', 'ван', 'фон', 'дер', 'ден', 'аль', 'эль',
    'ибн', 'оглы', 'улы', 'тен', 'бен',
  ];

  function nameTokens(name) {
    return normTitle(name).split(' ').filter(Boolean);
  }

  function surname(name) {
    const parts = nameTokens(name);
    if (!parts.length) return '';
    let index = parts.length - 1;
    while (index > 0 && NAME_PARTICLES.indexOf(parts[index - 1]) !== -1) index -= 1;
    return parts.slice(index).join(' ');
  }

  function levenshtein(a, b) {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    let previous = [];
    for (let j = 0; j <= b.length; j += 1) previous[j] = j;
    for (let i = 1; i <= a.length; i += 1) {
      const current = [i];
      for (let j = 1; j <= b.length; j += 1) {
        const cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
        current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
      }
      previous = current;
    }
    return previous[b.length];
  }

  function surnameSimilarity(a, b) {
    const left = surname(a);
    const right = surname(b);
    if (!left || !right) return 0;
    if (left === right) return 1;
    const leftLast = left.split(' ').pop();
    const rightLast = right.split(' ').pop();
    if (leftLast === rightLast) return 0.95;
    const leftMain = leftLast.length >= rightLast.length ? leftLast : rightLast;
    const rightMain = leftMain === leftLast ? rightLast : leftLast;
    const maxLen = Math.max(leftMain.length, rightMain.length);
    const distanceScore = 1 - levenshtein(leftMain, rightMain) / maxLen;
    let prefix = 0;
    while (
      prefix < leftMain.length &&
      prefix < rightMain.length &&
      leftMain.charAt(prefix) === rightMain.charAt(prefix)
    ) {
      prefix += 1;
    }
    // Plural/adjective endings ("Стругацкие" vs "Стругацкий") differ at the tail.
    const prefixScore = prefix >= 3 ? prefix / maxLen : 0;
    return Math.max(distanceScore, prefixScore);
  }

  function givenNameSimilarity(a, b) {
    const left = nameTokens(a);
    const right = nameTokens(b);
    if (!left.length || !right.length) return 0;
    const leftFirst = left[0];
    const rightFirst = right[0];
    if (leftFirst === rightFirst) return 1;
    if (leftFirst.length <= 3 && rightFirst.indexOf(leftFirst) === 0) return 0.9;
    if (rightFirst.length <= 3 && leftFirst.indexOf(rightFirst) === 0) return 0.9;
    const maxLen = Math.max(leftFirst.length, rightFirst.length);
    return Math.max(0, 1 - levenshtein(leftFirst, rightFirst) / maxLen);
  }

  function authorMatches(bookAuthor, authorRu) {
    if (!bookAuthor || !authorRu) return false;
    return surnameSimilarity(bookAuthor, authorRu) >= AUTHOR_ACCEPT;
  }

  function authorRank(candidateName, authorRu) {
    const surnameScore = surnameSimilarity(candidateName, authorRu);
    if (surnameScore < AUTHOR_ACCEPT) return 0;
    return surnameScore * 0.85 + givenNameSimilarity(candidateName, authorRu) * 0.15;
  }

  function pick(candidates, books, authorRu) {
    let best = null;
    const knownAuthor = !!normTitle(authorRu);

    books.forEach(function (book) {
      const matches = knownAuthor ? authorMatches(book.author, authorRu) : false;
      if (knownAuthor && !matches) return;
      candidates.forEach(function (candidate) {
        const score = similarity(book.title, candidate.text);
        if (!score) return;
        // Wikipedia titles need author verification even when the author is
        // unknown; a translation is trusted only when there is no author to check.
        if (candidate.strict && !matches) return;
        // Uploads carry their own tags in brackets ("[litres]", "[2016]", "[худ. …]").
        // Between two equally named uploads the plain one is the better default.
        const tags = (String(book.title).match(/\[[^\]]*\]/g) || []).length;
        const total = score + (matches ? 0.15 : 0) - tags * 0.03;
        if (!best || total > best.score) best = { book: book, score: total };
      });
    });

    return best;
  }

  // Russian transliteration varies (Герберт/Херберт, Толкин/Толкиен), while
  // Flibusta's author search matches the stored spelling literally.
  function surnameVariants(name) {
    const base = surname(name);
    const variants = [];
    if (!base) return variants;
    function add(value) {
      if (value && variants.indexOf(value) === -1 && variants.length < 4) variants.push(value);
    }
    add(base);
    const swaps = { г: 'х', х: 'г', э: 'е', е: 'э', й: 'и', и: 'й' };
    for (let i = 0; i < base.length; i += 1) {
      const replacement = swaps[base.charAt(i)];
      if (replacement) add(base.slice(0, i) + replacement + base.slice(i + 1));
    }
    return variants;
  }

  async function resolveViaAuthor(candidates, authorRu, run) {
    if (!authorRu) return null;
    const full = normTitle(authorRu);
    const sn = surname(authorRu);
    const queries = surnameVariants(authorRu);
    if (!queries.length) queries.push(authorRu);
    else if (sn !== full && queries.indexOf(full) === -1) queries.push(authorRu);

    let ranked = [];
    for (const query of queries) {
      if (run && run.cancelled) throw cancelledError();
      const found = await flibSearch(query, run);
      ranked = found.authors
        .map(function (author) {
          return { author: author, score: authorRank(author.name, authorRu) };
        })
        .filter(function (entry) {
          return entry.score > 0;
        })
        .sort(function (a, b) {
          return b.score - a.score;
        })
        .slice(0, 2);
      if (ranked.length) break;
    }

    let best = null;
    let lastError = null;
    for (const entry of ranked) {
      if (run && run.cancelled) throw cancelledError();
      let html;
      try {
        html = await flibGet(FLIB + '/a/' + entry.author.id, run);
      } catch (error) {
        if (error && error.cancelled) throw error;
        lastError = error;
        continue;
      }
      const books = parseAuthorBooks(html, entry.author.name);
      const hit = pick(candidates, books, authorRu);
      if (hit && (!best || hit.score > best.score)) best = hit;
    }
    if (!best && lastError) throw lastError;
    return best;
  }

  // Formats are read off the book page: only it knows whether this upload has
  // epub or just fb2.
  async function bookFormats(id, run) {
    const html = await flibGet(FLIB + '/b/' + id, run);
    const formats = [];

    function addFormat(raw) {
      let format = String(raw || '').trim().toLowerCase();
      format = format.split('/').pop().split(/\s+/)[0];
      if (FORMATS.indexOf(format) !== -1 && formats.indexOf(format) === -1) formats.push(format);
    }

    // Logged-in pages hide the direct format links in a <select id="useropt">.
    const selectMatch = html.match(/<select[^>]*\bid=["']useropt["'][^>]*>([\s\S]*?)<\/select>/i);
    if (selectMatch) {
      const optionRe = /<option\b[^>]*>([\s\S]*?)<\/option>/gi;
      let option;
      while ((option = optionRe.exec(selectMatch[1]))) {
        const valueMatch = option[0].match(/\bvalue=["']([^"']+)["']/i);
        addFormat(valueMatch ? valueMatch[1] : stripTags(option[1]));
      }
    }

    // Direct links belong to this book's id (guest pages and older layouts).
    const safeId = String(id).replace(/[^0-9]/g, '');
    const linkRe = new RegExp('href="/b/' + safeId + '/([a-z0-9]+)"', 'gi');
    let match;
    while ((match = linkRe.exec(html))) {
      addFormat(match[1]);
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
      if (!record.id || !Array.isArray(record.formats) || !record.formats.length) return null;
      return record;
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

  async function lookup(book, run) {
    const base = plainTitle(book.title);
    const candidates = [];
    let incomplete = false;

    function add(text, strict) {
      const value = cleanText(text);
      if (!value) return;
      const normalized = normTitle(value);
      for (let i = 0; i < candidates.length; i += 1) {
        if (normTitle(candidates[i].text) === normalized) {
          if (!strict) candidates[i].strict = false;
          return;
        }
      }
      candidates.push({ text: value, strict: strict });
    }

    // An edition already published in Russian hands us the title for free.
    const russianEdition = /russian|русск/i.test(book.language);
    if (russianEdition) add(base, false);

    const [wiki, translatedRaw, authorRuRaw] = await Promise.all([
      russianEdition
        ? Promise.resolve([])
        : wikiTitles(base, run).catch(function (error) {
            if (error && error.cancelled) throw error;
            incomplete = true;
            return [];
          }),
      translate(base, run).catch(function (error) {
        if (error && error.cancelled) throw error;
        incomplete = true;
        return '';
      }),
      translate(book.author, run).catch(function (error) {
        if (error && error.cancelled) throw error;
        incomplete = true;
        return '';
      }),
    ]);
    const translated = cleanText(translatedRaw);
    const authorRu = cleanText(authorRuRaw);
    const manualQuery = translated || base;

    rankWikiHits(wiki, translated || base)
      .slice(0, 2)
      .forEach(function (title) {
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
    let flibFailed = false;
    for (const candidate of pool) {
      if (run && run.cancelled) throw cancelledError();
      try {
        books.push.apply(books, (await flibSearch(candidate.text, run)).books);
        answered = true;
      } catch (error) {
        if (error && error.cancelled) throw error;
        // Flibusta unreachable now: hammering it with the remaining candidates and
        // the author fallback only keeps the panel spinning for half a minute.
        incomplete = true;
        flibFailed = true;
        break;
      }
    }

    if (!answered) {
      return {
        manual: true,
        query: manualQuery,
        transient: true,
      };
    }

    let best = pick(pool, books, authorRu);
    if ((!best || best.score < ACCEPT) && !flibFailed && authorRu) {
      try {
        const viaAuthor = await resolveViaAuthor(pool, authorRu, run);
        if (viaAuthor && (!best || viaAuthor.score > best.score)) best = viaAuthor;
      } catch (error) {
        if (error && error.cancelled) throw error;
        incomplete = true;
      }
    }

    if (!best || best.score < ACCEPT) {
      // "Flibusta answered and has nothing" is a result worth remembering.
      // An incomplete lookup (network/HTTP error) is not: caching that would hide
      // the book for a week after one bad minute.
      return {
        manual: true,
        query: manualQuery,
        transient: incomplete,
      };
    }

    let formats = [];
    try {
      formats = await bookFormats(best.book.id, run);
    } catch (error) {
      if (error && error.cancelled) throw error;
      incomplete = true;
    }
    if (!formats.length) {
      // Never cache a found book without format links: retry on the next visit.
      return {
        manual: true,
        query: manualQuery,
        transient: true,
      };
    }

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
  let activeRecord = null;
  let pendingUuid = '';
  let activeRun = null;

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

  function recordKey(record) {
    if (!record) return 'none';
    if (record.manual) return 'manual:' + record.query;
    return (
      'book:' + record.id + ':' + record.ru + ':' + (record.author || '') + ':' +
      (record.formats || []).join(',')
    );
  }

  // Formats are the point of the whole lookup: one click straight to fb2/epub/mobi
  // instead of a search page with twenty same-named uploads.
  function renderLine(record) {
    const line = document.getElementById(LINE_ID);
    if (!line) return;

    // ensure() runs after every DOM mutation; rebuilding unchanged links would
    // trigger the observer again and make clicks race against a 50 ms repaint.
    const key = recordKey(record);
    if (line.dataset && line.dataset.renderedKey === key) return;
    if (line.dataset) line.dataset.renderedKey = key;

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
    const pendingText = 'ищу русское издание…';
    if (line && line.textContent !== pendingText) {
      line.textContent = pendingText;
      if (line.dataset) delete line.dataset.renderedKey;
    }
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
      cancelRun(activeRun);
      activeRun = null;
      pendingUuid = '';
      activeUuid = book.uuid;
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
    const run = createRun();
    activeRun = run;
    let record;
    try {
      record = await lookup(book, run);
    } catch (error) {
      if (run.cancelled) return;
      record = { manual: true, query: plainTitle(book.title), transient: true };
    }
    if (run.cancelled || activeRun !== run || book.uuid !== activeUuid) return;
    activeRun = null;
    if (pendingUuid === book.uuid) pendingUuid = '';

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
  function scheduleEnsure() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(function () {
      scheduled = false;
      ensure();
    }, 50);
  }

  new MutationObserver(function (records) {
    for (let i = 0; i < records.length; i += 1) {
      const target = records[i].target;
      if (
        target &&
        target.nodeType === 1 &&
        target.closest &&
        target.closest('#' + PANEL_ID)
      ) {
        continue;
      }
      scheduleEnsure();
      return;
    }
  }).observe(document.documentElement, { childList: true, subtree: true });

  window.addEventListener('resize', scheduleEnsure);

  if (window.matchMedia) {
    const media = window.matchMedia('(min-width: 1024px)');
    const onMediaChange = function () {
      scheduleEnsure();
    };
    if (media.addEventListener) media.addEventListener('change', onMediaChange);
    else if (media.addListener) media.addListener(onMediaChange);
  }

  document.addEventListener('turbo:before-render', function () {
    cancelRun(activeRun);
    activeRun = null;
    pendingUuid = '';
  });

  document.addEventListener('turbo:load', function () {
    cancelRun(activeRun);
    activeRun = null;
    pendingUuid = '';
    activeUuid = '';
    activeRecord = null;
    ensure();
  });

  document.addEventListener('turbo:render', scheduleEnsure);
})();
