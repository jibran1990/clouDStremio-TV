/* clouDStremio Tizen — Search Screen (Multi-addon Search + Recent + Direct URL Play) */
(function (root) {
  'use strict';
  var CS = root.CS = root.CS || {};

  var COLS = 6;

  function mount(container) {
    CS.app.setChrome(true, 'search');

    container.innerHTML =
      '<div class="screen screen-padded" id="search-scroll">' +
        '<div class="screen-title-row">' +
          '<div><h1 class="screen-title">Search</h1><div class="screen-subtitle">Search Movies &amp; Series, or paste a direct http(s) stream URL</div></div>' +
        '</div>' +
        '<div class="search-bar-row">' +
          '<div class="search-input-wrap">' +
            CS.env.ICONS.search +
            '<input id="search-input" class="tv-input search-input focusable" type="text" placeholder="Type title or paste stream URL…">' +
          '</div>' +
          '<button class="btn btn-primary focusable" id="search-go" style="height:68px;padding:0 34px;">Search</button>' +
          '<button class="btn btn-ghost focusable" id="search-clear" style="height:68px;margin-left:12px;">Clear</button>' +
        '</div>' +
        '<div class="pill-bar" id="search-history"></div>' +
        '<div class="search-status" id="search-status"></div>' +
        '<div class="poster-grid" id="search-grid"></div>' +
      '</div>';

    var inputEl = container.querySelector('#search-input');
    var goBtn = container.querySelector('#search-go');
    var clearBtn = container.querySelector('#search-clear');
    var histEl = container.querySelector('#search-history');
    var statusEl = container.querySelector('#search-status');
    var gridEl = container.querySelector('#search-grid');

    var topRow = [inputEl, goBtn, clearBtn];
    var histBtns = [];
    var cardNodes = [];
    var zone = 'bar'; /* 'bar' | 'hist' | 'grid' */
    var barIdx = 0;
    var histIdx = 0;
    var gridIdx = 0;

    function renderHistory() {
      var list = CS.store.get().searchHistory || [];
      histEl.innerHTML = '';
      histBtns = [];
      list.forEach(function (q, i) {
        var b = CS.env.el('button', 'pill focusable', CS.env.esc(q));
        b.addEventListener('click', function () {
          inputEl.value = q;
          runSearch(q);
        });
        histEl.appendChild(b);
        histBtns.push(b);
      });
    }

    function runSearch(raw) {
      var q = String(raw != null ? raw : inputEl.value || '').trim();
      if (!q) return;
      if (/^https?:\/\//i.test(q)) {
        CS.app.playDirectUrl(q, 'Direct Stream');
        return;
      }
      CS.store.pushSearch(q);
      renderHistory();
      statusEl.textContent = 'Searching for "' + q + '"…';
      gridEl.innerHTML = '<div class="loading-row"><div class="loading-dot"></div>Searching addons…</div>';
      cardNodes = [];
      CS.stremio.fetchSearchAll(q, CS.store.enabledAddons()).then(function (list) {
        gridEl.innerHTML = '';
        cardNodes = [];
        if (!list.length) {
          statusEl.textContent = 'No results for "' + q + '".';
          return;
        }
        statusEl.textContent = list.length + ' result' + (list.length === 1 ? '' : 's') + ' for "' + q + '"';
        list.forEach(function (it, idx) {
          var card = CS.views.home.makeCard(it);
          card.addEventListener('click', function () {
            gridIdx = idx;
            CS.app.openDetail(it, false);
          });
          gridEl.appendChild(card);
          cardNodes.push(card);
        });
        zone = 'grid';
        gridIdx = 0;
        applyFocus();
      }).catch(function () {
        statusEl.textContent = 'Search failed. Check your connection.';
        gridEl.innerHTML = '';
      });
    }

    function applyFocus() {
      if (zone === 'bar') CS.router.setFocus(topRow[barIdx]);
      else if (zone === 'hist' && histBtns[histIdx]) CS.router.setFocus(histBtns[histIdx]);
      else if (zone === 'grid' && cardNodes[gridIdx]) CS.router.setFocus(cardNodes[gridIdx]);
      else { zone = 'bar'; barIdx = 0; CS.router.setFocus(topRow[0]); }
    }

    goBtn.addEventListener('click', function () { runSearch(); });
    clearBtn.addEventListener('click', function () {
      inputEl.value = '';
      gridEl.innerHTML = '';
      cardNodes = [];
      statusEl.textContent = '';
      zone = 'bar';
      barIdx = 0;
      applyFocus();
    });

    CS.router.setZone('content');
    CS.router.setContentHandler(function (code) {
      var K = CS.env.KEYS;
      if (zone === 'bar') {
        if (code === K.RIGHT) { barIdx = Math.min(topRow.length - 1, barIdx + 1); applyFocus(); }
        else if (code === K.LEFT) {
          if (barIdx === 0) { CS.app.focusSidebar('search'); return; }
          barIdx--; applyFocus();
        } else if (code === K.DOWN) {
          if (histBtns.length) { zone = 'hist'; histIdx = 0; applyFocus(); }
          else if (cardNodes.length) { zone = 'grid'; gridIdx = 0; applyFocus(); }
        } else if (code === K.ENTER) {
          if (barIdx === 0) {
            if (document.activeElement === inputEl) { inputEl.blur(); runSearch(); }
            else inputEl.focus();
          } else topRow[barIdx].click();
        } else if (code === K.RETURN || code === K.ESC || code === K.BACK_WEB) CS.app.focusSidebar('search');
        return;
      }
      if (zone === 'hist') {
        if (code === K.RIGHT) { histIdx = Math.min(histBtns.length - 1, histIdx + 1); applyFocus(); }
        else if (code === K.LEFT) {
          if (histIdx === 0) { CS.app.focusSidebar('search'); return; }
          histIdx--; applyFocus();
        } else if (code === K.UP) { zone = 'bar'; applyFocus(); }
        else if (code === K.DOWN && cardNodes.length) { zone = 'grid'; gridIdx = 0; applyFocus(); }
        else if (code === K.ENTER) histBtns[histIdx].click();
        else if (code === K.RETURN || code === K.ESC || code === K.BACK_WEB) CS.app.focusSidebar('search');
        return;
      }
      if (code === K.RIGHT) { gridIdx = Math.min(cardNodes.length - 1, gridIdx + 1); applyFocus(); }
      else if (code === K.LEFT) {
        if (gridIdx % COLS === 0) { CS.app.focusSidebar('search'); return; }
        gridIdx--; applyFocus();
      } else if (code === K.DOWN) {
        if (gridIdx + COLS < cardNodes.length) { gridIdx += COLS; applyFocus(); }
        else if (gridIdx < cardNodes.length - 1) { gridIdx = cardNodes.length - 1; applyFocus(); }
      } else if (code === K.UP) {
        if (gridIdx - COLS >= 0) { gridIdx -= COLS; applyFocus(); }
        else if (histBtns.length) { zone = 'hist'; applyFocus(); }
        else { zone = 'bar'; applyFocus(); }
      } else if (code === K.ENTER && cardNodes[gridIdx]) {
        CS.app.openDetail(cardNodes[gridIdx]._item, false);
      } else if (code === K.RETURN || code === K.ESC || code === K.BACK_WEB) CS.app.focusSidebar('search');
    });

    renderHistory();
    applyFocus();
  }

  function unmount() {}

  CS.views = CS.views || {};
  CS.views.search = { mount: mount, unmount: unmount };
})(typeof window !== 'undefined' ? window : globalThis);
