// ==UserScript==
// @name         Steam → RuTracker
// @namespace    https://github.com/ripxsip/web-userscripts
// @version      1.0.2
// @downloadURL  https://raw.githubusercontent.com/ripxsip/web-userscripts/main/steam-to-rutracker.user.js
// @updateURL    https://raw.githubusercontent.com/ripxsip/web-userscripts/main/steam-to-rutracker.user.js
// @description  Adds a "Скачать" button on Steam store pages that opens a RuTracker search for the game title.
// @author       ripxsip
// @match        https://store.steampowered.com/app/*
// @match        https://store.steampowered.com/agecheck/app/*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=rutracker.org
// @grant        none
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  const BTN_ID = 'steam-rutracker-btn';
  const SEARCH_URL = 'https://rutracker.org/forum/tracker.php?nm=';
  const LABEL = 'Скачать';

  // Download arrow, drawn in currentColor so it fits Steam's blue button.
  const ICON =
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" ' +
    'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
    'stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M12 3v12"></path><path d="m7 11 5 5 5-5"></path><path d="M4 20h16"></path>' +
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
    return cleanName(
      (document.title || '')
        .replace(/^Save\s+\d+%\s+on\s+/i, '')
        .replace(/\s+on\s+Steam\s*$/i, '')
        .replace(/^Steam\s*::\s*/i, '')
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
      'z-index:2147483647;box-shadow:0 2px 10px rgba(0,0,0,.4);}';
    document.head.appendChild(style);
  }

  function ensureButton() {
    if (document.getElementById(BTN_ID)) return;

    const name = getGameName();
    if (!name) return;

    const btn = document.createElement('a');
    btn.id = BTN_ID;
    btn.className = 'btnv6_blue_hoverfade btn_medium';
    btn.href = SEARCH_URL + encodeURIComponent(name);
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

  // Steam renders parts of the header after load and on resize (responsive layout),
  // so put the button back if it disappears.
  let scheduled = false;
  new MutationObserver(function () {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(function () {
      scheduled = false;
      if (document.getElementById(BTN_ID)) return;
      if (document.querySelector('.apphub_OtherSiteInfo, #appHubAppName, .apphub_AppName')) {
        ensureButton();
      }
    });
  }).observe(document.body, { childList: true, subtree: true });
})();
