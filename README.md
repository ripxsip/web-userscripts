# web-userscripts

Набор полезных userscripts для Violentmonkey (работают и в Tampermonkey).

## Скрипты

### [imdb-kinopoisk-letterboxd-link.user.js](imdb-kinopoisk-letterboxd-link.user.js)

**IMDb ↔ Кинопоиск ↔ Letterboxd** — на страницах фильмов IMDb, Кинопоиска и Letterboxd
добавляет панель с кнопками перехода на тот же фильм на двух других сайтах,
кнопку «Смотреть онлайн» (kinokino.win) и «RuTracker» (поиск по названию и году).

- Сам находит ID фильма на связанных сайтах: IMDb ID из URL, Wikidata и поиска,
  Кинопоиск — через поиск, Letterboxd — через `/imdb/<id>/`.

Установка: [raw](https://raw.githubusercontent.com/ripxsip/web-userscripts/main/imdb-kinopoisk-letterboxd-link.user.js)

### [imdb-watchlist-pick-random.user.js](imdb-watchlist-pick-random.user.js)

**IMDb Watchlist — Pick Random** — добавляет кнопку «Pick random» слева от
сортировки на странице watchlist IMDb, в любом списке и в чартах (Top 250,
Top 250 TV, box office и т.д.) и открывает случайный фильм или сериал из списка.

- Подхватывает весь список, а не только первую страницу: если в watchlist больше
  250 тайтлов, скроллит список, пока IMDb не догрузит остальные.
- В чартах и списках учитывает текущую сортировку и фильтры — рандомит только
  то, что реально показано на странице.
- Работает на: `imdb.com/user/*/watchlist*`, `imdb.com/list/*`,
  `imdb.com/chart/*`.

Установка: [raw](https://raw.githubusercontent.com/ripxsip/web-userscripts/main/imdb-watchlist-pick-random.user.js)

### [steam-to-rutracker.user.js](steam-to-rutracker.user.js)

**Steam → RuTracker** — на странице игры в Steam добавляет рядом с «Community Hub»
кнопку «Скачать». Не одобряем.

Установка: [raw](https://raw.githubusercontent.com/ripxsip/web-userscripts/main/steam-to-rutracker.user.js)

### [rym-to-nicotine/](rym-to-nicotine/)

**RateYourMusic → Nicotine+** — кнопки «Искать в Nicotine+» / «Копировать» / «Открыть на YouTube» /
«Открыть в Spotify» на странице релиза RYM и стрелка скачивания у каждого альбома
в дискографии. Поиск в Soulseek запускает плагин Nicotine+ через локальный мост
`127.0.0.1:8735`.

Установка:

1. Скопировать `rym-to-nicotine/nicotine-plugin/rym_bridge` в `%APPDATA%\nicotine\plugins\`
   и включить **RYM Bridge** в Настройках → Плагины Nicotine+.
2. Поставить userscript: [raw](https://raw.githubusercontent.com/ripxsip/web-userscripts/main/rym-to-nicotine/rym-to-nicotine.user.js).
