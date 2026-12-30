/* clouDStremio Tizen — Library Screen (Synced Stremio Library + Filters) */
(function (root) {
  'use strict';
  var CS = root.CS = root.CS || {};

  var COLS = 6;

  function mount(container) {
    CS.app.setChrome(true, 'library');

    var filters = [
      { id: 'all', label: 'All' },
      { id: 'movie', label: 'Movies' },
      { id: 'series', label: 'Series' }
    ];
    var fIdx = 0;
    var gIdx = 0;
    var zone = 'filters';
    var filterBtns = [];
    var cardNodes = [];

    container.innerHTML =
      '<div class="screen screen-padded">' +
        '<div class="screen-title-row">' +
          '<div><h1 class="screen-title">Library</h1><div class="screen-subtitle" id="lib-sub">Synced with your Stremio account</div></div>' +
          '<button class="btn btn-sm btn-ghost focusable" id="lib-sync">Sync Now</button>' +
        '</div>' +
        '<div class="pill-bar" id="lib-filters"></div>' +
        '<div class="poster-grid" id="lib-grid"></div>' +
      '</div>';

    var subEl = container.querySelector('#lib-sub');
    var syncBtn = container.querySelector('#lib-sync');
    var filtersEl = container.querySelector('#lib-filters');
    var gridEl = container.querySelector('#lib-grid');

    function renderFilters() {
      filtersEl.innerHTML = '';
      filterBtns = [];
      filters.forEach(function (f, i) {
        var b = CS.env.el('button', 'pill focusable' + (i === fIdx ? ' active' : ''), f.label);
        b.addEventListener('click', function () {
          fIdx = i;
          renderFilters();
          renderGrid();
        });
        filtersEl.appendChild(b);
        filterBtns.push(b);
      });
    }

    function renderGrid() {
      var filter = filters[fIdx].id;
      var raw = (CS.store.get().library || []).filter(function (it) {
        return it && it._id && !it.removed && (filter === 'all' || it.type === filter);
      });
      subEl.textContent = raw.length + ' saved title' + (raw.length === 1 ? '' : 's');
      gridEl.innerHTML = '';
      cardNodes = [];
      if (!raw.length) {
        gridEl.innerHTML = '<div class="empty-state"><h3>Your library is empty</h3><p>Add movies or series from any title page, or sign in to sync your Stremio account.</p></div>';
        return;
      }
      raw.forEach(function (entry, idx) {
        var item = CS.stremio.normalizeItem({
          id: entry._id,
          type: entry.type,
          name: entry.name || entry._id,
          poster: entry.poster
        }, entry.type);
        var card = CS.views.home.makeCard(item);
        card.addEventListener('click', function () {
          gIdx = idx;
          CS.app.openDetail(item, false);
        });
        gridEl.appendChild(card);
        cardNodes.push(card);
      });
      if (gIdx >= cardNodes.length) gIdx = Math.max(0, cardNodes.length - 1);
    }

    function applyFocus() {
      if (zone === 'sync') CS.router.setFocus(syncBtn);
      else if (zone === 'filters' && filterBtns[fIdx]) CS.router.setFocus(filterBtns[fIdx]);
      else if (zone === 'grid' && cardNodes[gIdx]) CS.router.setFocus(cardNodes[gIdx]);
      else { zone = 'filters'; CS.router.setFocus(filterBtns[fIdx]); }
    }

    syncBtn.addEventListener('click', function () {
      var authKey = CS.store.get().authKey;
      if (!authKey) {
        CS.env.toast('Sign in to sync your library from Stremio');
        return;
      }
      CS.env.toast('Syncing library…', 1800);
      CS.stremio.pullLibrary(authKey).then(function (list) {
        CS.store.get().library = list || [];
        CS.store.save();
        renderGrid();
        CS.env.toast('Library synced (' + list.length + ' items)');
      }).catch(function (err) {
        CS.env.toast(err.message || 'Sync failed');
      });
    });

    CS.router.setZone('content');
    CS.router.setContentHandler(function (code) {
      var K = CS.env.KEYS;
      if (zone === 'sync') {
        if (code === K.DOWN) { zone = 'filters'; applyFocus(); }
        else if (code === K.LEFT) { zone = 'filters'; applyFocus(); }
        else if (code === K.ENTER) syncBtn.click();
        else if (code === K.RETURN || code === K.ESC || code === K.BACK_WEB) CS.app.focusSidebar('library');
        return;
      }
      if (zone === 'filters') {
        if (code === K.RIGHT) {
          if (fIdx === filterBtns.length - 1) zone = 'sync';
          else fIdx++;
          applyFocus();
        } else if (code === K.LEFT) {
          if (fIdx === 0) { CS.app.focusSidebar('library'); return; }
          fIdx--; applyFocus();
        } else if (code === K.UP) { zone = 'sync'; applyFocus(); }
        else if (code === K.DOWN && cardNodes.length) { zone = 'grid'; gIdx = 0; applyFocus(); }
        else if (code === K.ENTER) filterBtns[fIdx].click();
        else if (code === K.RETURN || code === K.ESC || code === K.BACK_WEB) CS.app.focusSidebar('library');
        return;
      }
      if (code === K.RIGHT) { gIdx = Math.min(cardNodes.length - 1, gIdx + 1); applyFocus(); }
      else if (code === K.LEFT) {
        if (gIdx % COLS === 0) { CS.app.focusSidebar('library'); return; }
        gIdx--; applyFocus();
      } else if (code === K.DOWN) {
        if (gIdx + COLS < cardNodes.length) { gIdx += COLS; applyFocus(); }
        else if (gIdx < cardNodes.length - 1) { gIdx = cardNodes.length - 1; applyFocus(); }
      } else if (code === K.UP) {
        if (gIdx - COLS >= 0) { gIdx -= COLS; applyFocus(); }
        else { zone = 'filters'; applyFocus(); }
      } else if (code === K.ENTER && cardNodes[gIdx]) {
        CS.app.openDetail(cardNodes[gIdx]._item, false);
      } else if (code === K.RETURN || code === K.ESC || code === K.BACK_WEB) CS.app.focusSidebar('library');
    });

    renderFilters();
    renderGrid();
    zone = cardNodes.length ? 'grid' : 'filters';
    applyFocus();
  }

  function unmount() {}

  CS.views = CS.views || {};
  CS.views.library = { mount: mount, unmount: unmount };
})(typeof window !== 'undefined' ? window : globalThis);
