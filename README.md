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
кнопку «Скачать», которая открывает поиск на RuTracker сразу в игровых разделах
(вся категория «Игры» для Windows — включая жанры и «Старые игры», плюс Linux и Mac),
отсортированный по сидам по убыванию. В правой колонке — оценки Metacritic (`METACRITIC`:
критики и игроки) сразу под отзывами Steam и время прохождения с HowLongToBeat нативными
строками в стиле Steam, сразу под `RELEASE DATE`: `MAIN STORY`, `MAIN + EXTRAS`,
`COMPLETIONIST` и, если у игры есть DLC с собственными оценками HLTB, `ALL DLC`.
Значения — ссылки на Metacritic/HLTB, в тултипе расшифровка. Не одобряем.

- Оценки Metacritic: критик-скор и slug PC-страницы обычно уже есть в `appdetails.metacritic`,
  юзер-скор тянется из JSON-эндпоинта Metacritic для платформы `pc` (дефолтный ответ — это
  lead-платформа: у Elden Ring там PS5 вместо PC). Если Steam не отдал `metacritic`-блок
  (Black Myth: Wukong), включается строгий fallback: поиск по английскому названию,
  принимается только точное совпадение нормализованного названия и года релиза PC-версии;
  если подходящих страниц несколько или год не совпал — строки нет. Строка стоит сразу
  под отзывами Steam (до `RELEASE DATE`); числа окрашены по шкале Metacritic, счётчики
  рецензий и оценок — в тултипе. Кэш отдельный (`steam-mc1:`) + stale-while-revalidate;
  для DLC, саундтреков и игр без страницы Metacritic строки нет.
- HLTB публичного API не имеет: поиск идёт через его внутренний токен-gated эндпоинт
  (`GM_xmlhttpRequest`, потому что нужен `Referer: howlongtobeat.com`). Название
  берётся английское из `store.steampowered.com/api/appdetails`, затем кандидаты
  сверяются по `profile_steam` на странице игры HLTB — так не путаются ремейки,
  переиздания и тёзки (Doom 1993 / Doom 2016).
- Строки собраны из тех же классов, что и «Разработчик»/«Издатель»
  (`.dev_row`/`.subtitle`/`.summary`), поэтому наследуют шрифт, цвет и uppercase-лейблы
  Steam; для узкой (responsive) вёрстки те же данные добавляются в `#appHeaderGridContainer`.
- Работает и на страницах DLC (тип `dlc` в `appdetails`): показывается время самого DLC.
- `ALL DLC` = сумма «Main + extras» всех DLC игры из выдачи HLTB, подтверждённых
  их `game_parent` (или `profile_steam` из списка DLC игры в Steam). Если HLTB не знает
  DLC игры (например, Skyrim SE — DLC уже в составе), строки нет.
- Строки не появляются задним числом: пока идёт запрос, на их месте уже стоят
  плейсхолдеры (`…`), а `MAIN STORY`/`MAIN + EXTRAS`/`COMPLETIONIST` заполняются
  сразу, как только найдена карточка игры; `ALL DLC` дописывается отдельной строкой
  после подсчёта DLC. Правая колонка поэтому не прыгает.
- Числа кешируются в `localStorage` и при следующем заходе показываются сразу,
  но запрос к HLTB повторяется на каждом заходе (stale-while-revalidate): строки
  правятся на месте, только если значение изменилось. Поэтому изменения на HLTB
  и исправления матчинга видны сразу, а не через месяц. Если перезапрос не удался —
  уже показанные числа остаются, а не пропадают.
- DLC, саундтреки и игры вне HLTB строк просто не показывают.

Установка: [raw](https://raw.githubusercontent.com/ripxsip/web-userscripts/main/steam-to-rutracker.user.js)

### [storygraph-download.user.js](storygraph-download.user.js)

**StoryGraph → Флибуста / Z-Library** — на странице книги в StoryGraph (`/books/<uuid>`) под
названием добавляет две кнопки: «Флибуста» и «Z-Library».

- «Флибуста» сама находит русское издание и даёт прямые ссылки на форматы (`fb2`/`epub`/`mobi`).
  Русское название ищется в два источника — поиск по ru.wikipedia («The Name of the Wind» →
  «Имя ветра») и перевод названия через Google Translate, — затем каждый кандидат проверяется
  поиском по Флибусте со сверкой автора. Если не сошлось: поиск по переведённой фамилии →
  страница автора → сопоставление с его книгами.
- «Z-Library» открывает поиск по «название + автор». Домен — константа `ZLIB` в начале скрипта,
  у Z-Library они периодически меняются.
- Если издание не нашлось, кнопка превращается в «Флибуста — искать» по переведённому названию,
  так что в гугл за русским названием идти не нужно.
- Найденное кэшируется в `GM_setValue` по uuid книги; «не нашёл» перепроверяется через неделю,
  а «Флибуста не ответила» не кэшируется вовсе.
- Почему так сложно: Флибуста не ищет по ISBN (в расширенном поиске только название, автор,
  серия, жанр, размер, год, формат, язык), не индексирует латиницу в имени автора и находит
  английское название, только если заливщик вписал его в скобки.

Установка: [raw](https://raw.githubusercontent.com/ripxsip/web-userscripts/main/storygraph-download.user.js)

### [rym-to-nicotine/](rym-to-nicotine/)

**RateYourMusic → Nicotine+** — кнопки «Искать в Nicotine+» / «Копировать» / «Открыть на YouTube» /
«Открыть в Spotify» на странице релиза RYM и стрелка скачивания у каждого альбома
в дискографии. Поиск в Soulseek запускает плагин Nicotine+ через локальный мост
`127.0.0.1:8735`.

Установка:

1. Скопировать `rym-to-nicotine/nicotine-plugin/rym_bridge` в `%APPDATA%\nicotine\plugins\`
   и включить **RYM Bridge** в Настройках → Плагины Nicotine+.
2. Поставить userscript: [raw](https://raw.githubusercontent.com/ripxsip/web-userscripts/main/rym-to-nicotine/rym-to-nicotine.user.js).
