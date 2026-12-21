// ==UserScript==
// @name         RateYourMusic → Nicotine+
// @namespace    https://github.com/ripxsip/web-userscripts
// @version      1.1.4
// @downloadURL  https://raw.githubusercontent.com/ripxsip/web-userscripts/main/rym-to-nicotine/rym-to-nicotine.user.js
// @updateURL    https://raw.githubusercontent.com/ripxsip/web-userscripts/main/rym-to-nicotine/rym-to-nicotine.user.js
// @description  Sends RateYourMusic releases to the local RYM Bridge plugin in Nicotine+, YouTube and Spotify: buttons on release pages, a download arrow next to every discography title on artist pages.
// @author       ripxsip
// @match        https://rateyourmusic.com/release/*
// @match        https://rateyourmusic.com/artist/*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=rateyourmusic.com
// @grant        GM.xmlHttpRequest
// @connect      127.0.0.1
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  const PANEL_ID = 'rym-nicotine-panel';
  const TOAST_ID = 'rym-nicotine-toast';
  const DOWNLOAD_BUTTON_CLASS = 'rym-nicotine-dl';
  const BRIDGE_URL = 'http://127.0.0.1:8735';
  const REQUEST_TIMEOUT = 4000;
  const STATUS_TIMEOUT = 6000;
  const TOAST_TIMEOUT = 5000;

  const DOWNLOAD_ICON =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" ' +
    'stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
    'stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M12 3v12"></path><path d="m7 11 5 5 5-5"></path><path d="M4 20h16"></path>' +
    '</svg>';

  const CHECK_ICON =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" ' +
    'stroke="currentColor" stroke-width="2.4" stroke-linecap="round" ' +
    'stroke-linejoin="round" aria-hidden="true">' +
    '<path d="m5 13 4 4L19 7"></path>' +
    '</svg>';

  const ERROR_MESSAGES = {
    not_connected: 'Nicotine+ не подключён к сети Soulseek',
    timeout: 'Nicotine+ не ответил вовремя',
    too_many_requests: 'Подождите секунду между поисками',
    search_failed: 'Nicotine+ не смог запустить поиск',
    empty_query: 'Пустой запрос',
    query_too_long: 'Слишком длинный запрос',
    origin_not_allowed: 'Плагин отклонил запрос'
  };

  const isReleasePage = location.pathname.indexOf('/release/') === 0;
  const isArtistPage = location.pathname.indexOf('/artist/') === 0;

  // ---------------------------------------------------------------- helpers

  function clean(value) {
    return (value || '').replace(/\s+/g, ' ').trim();
  }

  function decodeSlug(value) {
    if (!value) return '';

    const text = value.replace(/[-_]/g, ' ');

    try {
      return clean(decodeURIComponent(text));
    } catch (err) {
      return clean(text);
    }
  }

  function gmRequest(url) {
    return new Promise(function (resolve, reject) {
      if (typeof GM !== 'undefined' && GM.xmlHttpRequest) {
        GM.xmlHttpRequest({
          method: 'GET',
          url: url,
          timeout: REQUEST_TIMEOUT,
          onload: resolve,
          onerror: function () {
            reject(new Error('network'));
          },
          ontimeout: function () {
            reject(new Error('timeout'));
          }
        });
        return;
      }

      // Fallback for managers without GM.xmlHttpRequest; the plugin sends CORS headers.
      const controller = new AbortController();
      const timer = setTimeout(function () {
        controller.abort();
      }, REQUEST_TIMEOUT);

      fetch(url, { cache: 'no-store', signal: controller.signal })
        .then(function (response) {
          return response.text().then(function (text) {
            resolve({ status: response.status, responseText: text });
          });
        })
        .then(function (result) {
          clearTimeout(timer);
          return result;
        })
        .catch(function (error) {
          clearTimeout(timer);
          reject(error);
        });
    });
  }

  async function runSearch(term) {
    const response = await gmRequest(BRIDGE_URL + '/search?q=' + encodeURIComponent(term));

    let data = {};
    try {
      data = JSON.parse(response.responseText || '{}');
    } catch (err) {
      data = {};
    }

    if (response.status !== 200 || !data.ok) {
      throw new Error(data.error || 'HTTP ' + response.status);
    }

    return data;
  }

  function describeError(error) {
    const code = error && error.message;

    if (code && ERROR_MESSAGES[code]) return ERROR_MESSAGES[code];

    return 'Плагин RYM Bridge не отвечает — Nicotine+ запущен и плагин включён?';
  }

  function copyText(value) {
    function fallback() {
      if (!legacyCopy(value)) throw new Error('copy_failed');
    }

    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(value).catch(fallback);
    }

    return Promise.resolve().then(fallback);
  }

  function legacyCopy(value) {
    const area = document.createElement('textarea');
    area.value = value;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none;';
    document.body.appendChild(area);
    area.focus();
    area.select();

    let copied = false;
    try {
      copied = Boolean(document.execCommand('copy'));
    } catch (err) {
      copied = false;
    } finally {
      area.remove();
    }

    return copied;
  }

  let toastTimer = null;

  function showToast(message) {
    let toast = document.getElementById(TOAST_ID);

    if (!toast) {
      toast = document.createElement('div');
      toast.id = TOAST_ID;
      toast.setAttribute('role', 'status');
      toast.setAttribute('aria-live', 'polite');
      document.body.appendChild(toast);
    }

    toast.textContent = message;
    toast.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toast.style.display = 'none';
    }, TOAST_TIMEOUT);
  }

  function addStyle() {
    if (document.getElementById(PANEL_ID + '-style')) return;

    const style = document.createElement('style');
    style.id = PANEL_ID + '-style';
    style.textContent = [
      // release page panel
      '#' + PANEL_ID + '{display:flex;align-items:center;flex-wrap:wrap;gap:8px;',
      'margin:10px 0 0;font-size:13px;line-height:1.4;}',
      '#' + PANEL_ID + ' button, #' + PANEL_ID + ' a{font:inherit;padding:6px 12px;border-radius:4px;',
      'cursor:pointer;text-decoration:none;box-sizing:border-box;',
      'border:1px solid rgba(255,255,255,.22);background:rgba(255,255,255,.07);color:inherit;}',
      '#' + PANEL_ID + ' .rym-nicotine-status{font-size:12px;opacity:.75;}',
      '#' + PANEL_ID + ' .rym-nicotine-status:empty{display:none;}',
      '#' + PANEL_ID + '.rym-nicotine-floating{position:fixed;right:12px;bottom:12px;',
      'z-index:2147483647;margin:0;padding:8px;border-radius:6px;background:rgba(18,18,18,.94);',
      'border:1px solid rgba(255,255,255,.14);}',
      // artist page download arrow
      '.' + DOWNLOAD_BUTTON_CLASS + '{display:inline-flex;align-items:center;justify-content:center;',
      'width:1.5em;height:1.5em;margin-left:.3em;padding:0;border:0;border-radius:3px;',
      'background:transparent;color:inherit;cursor:pointer;vertical-align:middle;',
      'opacity:.55;transition:opacity .15s,background .15s;}',
      '.' + DOWNLOAD_BUTTON_CLASS + ':hover{opacity:1;background:var(--mono-e,rgba(127,127,127,.18));}',
      '.' + DOWNLOAD_BUTTON_CLASS + ':focus-visible{opacity:1;outline:2px solid currentColor;',
      'outline-offset:1px;}',
      '.' + DOWNLOAD_BUTTON_CLASS + '[data-state="busy"]{opacity:.3;pointer-events:none;}',
      '.' + DOWNLOAD_BUTTON_CLASS + '[data-state="done"]{opacity:1;color:#3c9a3c;}',
      '.' + DOWNLOAD_BUTTON_CLASS + '[data-state="error"]{opacity:1;color:#c0392b;}',
      '.' + DOWNLOAD_BUTTON_CLASS + ' svg{width:1em;height:1em;flex:none;}',
      // floating feedback
      '#' + TOAST_ID + '{display:none;position:fixed;right:14px;bottom:14px;z-index:2147483647;',
      'max-width:340px;padding:9px 13px;border-radius:6px;background:rgba(18,18,18,.95);',
      'color:#f0f0f0;border:1px solid rgba(255,255,255,.16);',
      'font:500 13px/1.4 system-ui,-apple-system,Segoe UI,Arial,sans-serif;',
      'box-shadow:0 4px 16px rgba(0,0,0,.35);}'
    ].join('');
    document.head.appendChild(style);
  }

  // ----------------------------------------------------------- release page

  // /release/<type>/<artist-slug>/<release-slug>/ — used when the markup changes.
  function releaseSlugs() {
    const parts = location.pathname.split('/').filter(Boolean);

    if (parts[0] !== 'release') return {};

    return {
      artist: decodeSlug(parts[2]),
      title: decodeSlug(parts[3])
    };
  }

  function getReleaseTitle() {
    const heading = document.querySelector('.album_title');

    if (heading) {
      // The heading also holds the shortcut input, the title is its first text node.
      for (const node of heading.childNodes) {
        if (node.nodeType === Node.TEXT_NODE) {
          const value = clean(node.textContent);
          if (value) return value;
        }
      }

      const inner = heading.querySelector('[itemprop="name"], .rendered_text');
      const innerValue = clean(inner && inner.textContent);
      if (innerValue) return innerValue;
    }

    return releaseSlugs().title || '';
  }

  function getReleaseArtist() {
    const selectors = [
      'span[itemprop="byArtist"] > a',
      '.album_artist_small a',
      '.album_artist a'
    ];

    for (const selector of selectors) {
      const link = document.querySelector(selector);
      const name = clean(link && link.textContent);
      if (name) return name;
    }

    return releaseSlugs().artist || '';
  }

  // Nicotine+ global search: "Artist Album" is what Soulseek file paths usually contain.
  function getReleaseTerm() {
    return clean([getReleaseArtist(), getReleaseTitle()].filter(Boolean).join(' '));
  }

  let statusTimer = null;

  function setPanelStatus(panel, message) {
    const status = panel.querySelector('.rym-nicotine-status');
    if (!status) return;

    status.textContent = message;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(function () {
      status.textContent = '';
    }, STATUS_TIMEOUT);
  }

  async function handleReleaseSearch(button, panel) {
    const term = getReleaseTerm();

    if (!term) {
      setPanelStatus(panel, 'Не удалось определить исполнителя и альбом');
      return;
    }

    button.disabled = true;
    setPanelStatus(panel, 'Ищу «' + term + '»…');

    try {
      await runSearch(term);
      setPanelStatus(panel, 'Открыл поиск в Nicotine+');
    } catch (error) {
      setPanelStatus(panel, describeError(error));
    } finally {
      button.disabled = false;
    }
  }

  async function handleReleaseCopy(panel) {
    const term = getReleaseTerm();

    if (!term) {
      setPanelStatus(panel, 'Не удалось определить исполнителя и альбом');
      return;
    }

    try {
      await copyText(term);
      setPanelStatus(panel, 'Скопировано: «' + term + '»');
    } catch (error) {
      setPanelStatus(panel, 'Не удалось скопировать');
    }
  }

  function youtubeSearchHref(term) {
    return 'https://www.youtube.com/results?search_query=' + encodeURIComponent(term);
  }

  // Windows/macOS protocol handler: the desktop app opens its search view.
  function spotifySearchHref(term) {
    return 'spotify:search:' + encodeURIComponent(term);
  }

  function buildPanel() {
    const panel = document.createElement('div');
    panel.id = PANEL_ID;

    const search = document.createElement('button');
    search.type = 'button';
    search.textContent = 'Искать в Nicotine+';
    search.addEventListener('click', function () {
      handleReleaseSearch(search, panel);
    });

    const copy = document.createElement('button');
    copy.type = 'button';
    copy.textContent = 'Копировать';
    copy.addEventListener('click', function () {
      handleReleaseCopy(panel);
    });

    // Обычная ссылка, а не fetch: браузер откроет YouTube в новой вкладке.
    const youtube = document.createElement('a');
    youtube.textContent = 'Открыть на YouTube';
    youtube.target = '_blank';
    youtube.rel = 'noopener noreferrer';
    youtube.title = 'Найти исполнителя и альбом на YouTube';
    const initialTerm = getReleaseTerm();
    youtube.href = initialTerm ? youtubeSearchHref(initialTerm) : 'https://www.youtube.com/';
    youtube.addEventListener('click', function (event) {
      const term = getReleaseTerm();

      if (!term) {
        event.preventDefault();
        setPanelStatus(panel, 'Не удалось определить исполнителя и альбом');
        return;
      }

      youtube.href = youtubeSearchHref(term);
    });

    // Custom protocol: a real link (not fetch) — the OS hands it to the Spotify app.
    const spotify = document.createElement('a');
    spotify.textContent = 'Открыть в Spotify';
    spotify.title = 'Найти исполнителя и альбом в Spotify';
    spotify.href = initialTerm ? spotifySearchHref(initialTerm) : 'spotify:search:';
    spotify.addEventListener('click', function (event) {
      const term = getReleaseTerm();

      if (!term) {
        event.preventDefault();
        setPanelStatus(panel, 'Не удалось определить исполнителя и альбом');
        return;
      }

      spotify.href = spotifySearchHref(term);
    });

    const status = document.createElement('span');
    status.className = 'rym-nicotine-status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');

    panel.append(search, copy, youtube, spotify, status);
    return panel;
  }

  function ensurePanel() {
    if (document.getElementById(PANEL_ID)) return;

    const panel = buildPanel();
    const heading = document.querySelector('.album_title');

    if (heading && heading.parentElement) {
      heading.insertAdjacentElement('afterend', panel);
    } else {
      panel.classList.add('rym-nicotine-floating');
      document.body.appendChild(panel);
    }

    addStyle();
  }

  // ------------------------------------------------------------ artist page

  function getArtistName() {
    const heading = document.querySelector('h1.artist_name_hdr, .artist_name h1');
    const fromHeading = clean(heading && heading.textContent);
    if (fromHeading) return fromHeading;

    const parts = location.pathname.split('/').filter(Boolean);
    return decodeSlug(parts[1]) || '';
  }

  function setButtonState(button, state, delay) {
    button.dataset.state = state;
    button.innerHTML = state === 'done' ? CHECK_ICON : DOWNLOAD_ICON;

    setTimeout(function () {
      delete button.dataset.state;
      button.innerHTML = DOWNLOAD_ICON;
    }, delay);
  }

  async function handleRowSearch(button, row) {
    const artist = getArtistName();
    const title = clean(row.querySelector('.disco_mainline a.album, a.album')?.textContent);
    const term = clean([artist, title].filter(Boolean).join(' '));

    if (!term || button.dataset.state === 'busy') return;

    button.dataset.state = 'busy';

    try {
      await runSearch(term);
      setButtonState(button, 'done', 1500);
    } catch (error) {
      setButtonState(button, 'error', 3000);
      showToast(describeError(error));
    }
  }

  function buildRowButton(row) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = DOWNLOAD_BUTTON_CLASS;
    button.title = 'Искать в Nicotine+';
    button.setAttribute('aria-label', 'Искать в Nicotine+');
    button.innerHTML = DOWNLOAD_ICON;

    button.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();
      handleRowSearch(button, row);
    });

    return button;
  }

  function ensureDownloadButtons() {
    if (!getArtistName()) return;

    for (const row of document.querySelectorAll('.disco_release')) {
      if (row.querySelector('.' + DOWNLOAD_BUTTON_CLASS)) continue;

      const link = row.querySelector('.disco_mainline a.album, a.album');
      if (!link) continue;

      link.insertAdjacentElement('afterend', buildRowButton(row));
    }

    addStyle();
  }

  // ------------------------------------------------------------------- boot

  function ensureUi() {
    if (isReleasePage) ensurePanel();
    else if (isArtistPage) ensureDownloadButtons();
  }

  ensureUi();

  // RYM re-renders parts of the page; put our controls back if they disappear.
  let scheduled = false;
  new MutationObserver(function () {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(function () {
      scheduled = false;
      ensureUi();
    });
  }).observe(document.documentElement, { childList: true, subtree: true });
})();
