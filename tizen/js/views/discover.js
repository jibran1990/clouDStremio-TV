/* clouDStremio Tizen — Discover Screen (Type + Catalog + Genre + Paginated Grid) */
(function (root) {
  'use strict';
  var CS = root.CS = root.CS || {};

  var COLS = 6;
  var DEFAULT_GENRES = ['All', 'Action', 'Adventure', 'Animation', 'Comedy', 'Crime', 'Drama', 'Fantasy', 'Horror', 'Mystery', 'Romance', 'Sci-Fi', 'Thriller'];

  function mount(container) {
    CS.app.setChrome(true, 'discover');

    var defs = CS.stremio.buildCatalogDefs(CS.store.enabledAddons());
    var selectedType = 'movie';
    var selectedGenre = 'All';
    var selectedDefIdx = 0;
    var items = [];
    var skip = 0;
    var loading = false;
    var zone = 'grid'; /* 'types' | 'genres' | 'grid' */
    var typeIdx = 0;
    var genreIdx = 0;
    var gridIdx = 0;

    container.innerHTML =
      '<div class="screen screen-padded" id="disc-scroll">' +
        '<div class="screen-title-row">' +
          '<div><h1 class="screen-title">Discover</h1><div class="screen-subtitle" id="disc-sub">Explore Movies &amp; Series across your addons</div></div>' +
        '</div>' +
        '<div class="pill-bar" id="disc-types"></div>' +
        '<div class="pill-bar" id="disc-genres"></div>' +
        '<div class="poster-grid" id="disc-grid"></div>' +
        '<div class="loading-row hidden" id="disc-loading"><div class="loading-dot"></div>Loading more titles…</div>' +
      '</div>';

    var scrollEl = container.querySelector('#disc-scroll');
    var typesEl = container.querySelector('#disc-types');
    var genresEl = container.querySelector('#disc-genres');
    var gridEl = container.querySelector('#disc-grid');
    var loadingEl = container.querySelector('#disc-loading');
    var subEl = container.querySelector('#disc-sub');

    var typeTabs = [
      { label: 'Movies', type: 'movie' },
      { label: 'Series', type: 'series' }
    ];
    defs.forEach(function (d) {
      if (d.addonId !== 'com.linvo.cinemeta') {
        typeTabs.push({ label: d.title, type: d.type, def: d });
      }
    });

    var typeButtons = [];
    var genreButtons = [];
    var cardNodes = [];

    function activeDef() {
      var tab = typeTabs[typeIdx] || typeTabs[0];
      if (tab.def) return tab.def;
      var matches = defs.filter(function (d) { return d.type === tab.type; });
      return matches[0] || {
        base: CS.stremio.CINEMETA,
        type: tab.type,
        id: 'top',
        title: tab.label,
        hasSkip: true,
        genres: DEFAULT_GENRES.slice(1)
      };
    }

    function renderTypes() {
      typesEl.innerHTML = '';
      typeButtons = [];
      typeTabs.forEach(function (t, i) {
        var btn = CS.env.el('button', 'pill focusable' + (i === typeIdx ? ' active' : ''), CS.env.esc(t.label));
        btn.addEventListener('click', function () {
          typeIdx = i;
          selectedType = t.type;
          selectedGenre = 'All';
          genreIdx = 0;
          renderTypes();
          renderGenres();
          fetchPage(true);
        });
        typesEl.appendChild(btn);
        typeButtons.push(btn);
      });
    }

    function renderGenres() {
      var def = activeDef();
      var gs = (def.genres && def.genres.length) ? ['All'].concat(def.genres.slice(0, 16)) : DEFAULT_GENRES;
      genresEl.innerHTML = '';
      genreButtons = [];
      gs.forEach(function (g, i) {
        var btn = CS.env.el('button', 'pill focusable' + (g === selectedGenre ? ' active' : ''), CS.env.esc(g));
        btn.addEventListener('click', function () {
          genreIdx = i;
          selectedGenre = g;
          renderGenres();
          fetchPage(true);
        });
        genresEl.appendChild(btn);
        genreButtons.push(btn);
      });
    }

    function appendCards(list) {
      for (var i = 0; i < list.length; i++) {
        var it = list[i];
        var card = CS.views.home.makeCard(it);
        var idx = cardNodes.length;
        (function (item, ci) {
          card.addEventListener('click', function () {
            gridIdx = ci;
            CS.app.openDetail(item, false);
          });
        })(it, idx);
        gridEl.appendChild(card);
        cardNodes.push(card);
      }
    }

    function fetchPage(reset) {
      if (loading) return;
      if (reset) {
        items = [];
        skip = 0;
        gridIdx = 0;
        cardNodes = [];
        gridEl.innerHTML = '';
      }
      var def = activeDef();
      subEl.textContent = def.title + (selectedGenre !== 'All' ? ' · ' + selectedGenre : '');
      loading = true;
      loadingEl.classList.remove('hidden');
      CS.stremio.fetchCatalog(def, { genre: selectedGenre, skip: skip }).then(function (list) {
        loading = false;
        loadingEl.classList.add('hidden');
        if (!list.length && reset) {
          gridEl.innerHTML = '<div class="empty-state"><h3>No titles found</h3><p>Try a different genre or catalog.</p></div>';
          return;
        }
        items = items.concat(list);
        skip += list.length;
        appendCards(list);
        if (reset && cardNodes.length && zone === 'grid') applyFocus();
      }).catch(function () {
        loading = false;
        loadingEl.classList.add('hidden');
        if (reset) {
          gridEl.innerHTML = '<div class="empty-state"><h3>Could not load catalog</h3><p>Check your connection and try again.</p></div>';
        }
      });
    }

    function applyFocus() {
      if (zone === 'types' && typeButtons[typeIdx]) {
        CS.router.setFocus(typeButtons[typeIdx]);
      } else if (zone === 'genres' && genreButtons[genreIdx]) {
        CS.router.setFocus(genreButtons[genreIdx]);
      } else if (cardNodes[gridIdx]) {
        CS.router.setFocus(cardNodes[gridIdx]);
        if (gridIdx >= cardNodes.length - COLS * 2 && activeDef().hasSkip) {
          fetchPage(false);
        }
      } else if (typeButtons[typeIdx]) {
        zone = 'types';
        CS.router.setFocus(typeButtons[typeIdx]);
      }
    }

    CS.router.setZone('content');
    CS.router.setContentHandler(function (code) {
      var K = CS.env.KEYS;
      if (zone === 'types') {
        if (code === K.RIGHT) { typeIdx = Math.min(typeButtons.length - 1, typeIdx + 1); applyFocus(); }
        else if (code === K.LEFT) {
          if (typeIdx === 0) { CS.app.focusSidebar('discover'); return; }
          typeIdx--; applyFocus();
        } else if (code === K.DOWN) { zone = 'genres'; applyFocus(); }
        else if (code === K.ENTER) typeButtons[typeIdx].click();
        else if (code === K.RETURN || code === K.ESC || code === K.BACK_WEB) CS.app.focusSidebar('discover');
        return;
      }
      if (zone === 'genres') {
        if (code === K.RIGHT) { genreIdx = Math.min(genreButtons.length - 1, genreIdx + 1); applyFocus(); }
        else if (code === K.LEFT) {
          if (genreIdx === 0) { CS.app.focusSidebar('discover'); return; }
          genreIdx--; applyFocus();
        } else if (code === K.UP) { zone = 'types'; applyFocus(); }
        else if (code === K.DOWN && cardNodes.length) { zone = 'grid'; applyFocus(); }
        else if (code === K.ENTER) genreButtons[genreIdx].click();
        else if (code === K.RETURN || code === K.ESC || code === K.BACK_WEB) CS.app.focusSidebar('discover');
        return;
      }
      /* Grid */
      if (code === K.RIGHT) { gridIdx = Math.min(cardNodes.length - 1, gridIdx + 1); applyFocus(); }
      else if (code === K.LEFT) {
        if (gridIdx % COLS === 0) { CS.app.focusSidebar('discover'); return; }
        gridIdx = Math.max(0, gridIdx - 1); applyFocus();
      } else if (code === K.DOWN) {
        if (gridIdx + COLS < cardNodes.length) { gridIdx += COLS; applyFocus(); }
        else if (gridIdx < cardNodes.length - 1) { gridIdx = cardNodes.length - 1; applyFocus(); }
      } else if (code === K.UP) {
        if (gridIdx - COLS >= 0) { gridIdx -= COLS; applyFocus(); }
        else { zone = 'genres'; scrollEl.scrollTop = 0; applyFocus(); }
      } else if (code === K.ENTER && cardNodes[gridIdx]) {
        CS.app.openDetail(cardNodes[gridIdx]._item, false);
      } else if (code === K.RETURN || code === K.ESC || code === K.BACK_WEB) {
        CS.app.focusSidebar('discover');
      }
    });

    renderTypes();
    renderGenres();
    zone = 'types';
    applyFocus();
    fetchPage(true);
  }

  function unmount() {}

  CS.views = CS.views || {};
  CS.views.discover = { mount: mount, unmount: unmount };
})(typeof window !== 'undefined' ? window : globalThis);
