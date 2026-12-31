/* clouDStremio Tizen — Home Screen (Cinema Hero + Shelves) */
(function (root) {
  'use strict';
  var CS = root.CS = root.CS || {};

  var cachedRows = null;
  var savedRow = 0;
  var savedCol = 0;
  var heroItem = null;

  function makeCard(item, opts) {
    opts = opts || {};
    var esc = CS.env.esc;
    var shape = item.shape === 'landscape' ? 'card-landscape' : (item.shape === 'square' ? 'card-square' : '');
    var card = CS.env.el('div', 'card focusable ' + shape);
    var img = item.shape === 'landscape' ? (item.background || item.poster) : (item.poster || item.background);
    var pills = '';
    if (item.imdbRating) pills += '<span class="card-pill">★ ' + esc(item.imdbRating) + '</span>';
    if (item.progress != null && item.progress > 0) {
      pills += '<span class="card-pill card-pill-left">' + Math.round(item.progress * 100) + '%</span>';
    }
    var prog = (item.progress != null && item.progress > 0)
      ? '<div class="card-progress"><div class="card-progress-fill" style="width:' + Math.min(100, Math.round(item.progress * 100)) + '%"></div></div>'
      : '';
    var sub = item.episodeTitle || item.year || (item.type === 'series' ? 'Series' : 'Movie');
    card.innerHTML =
      '<div class="card-art">' +
        '<div class="card-fallback">' + esc(item.name) + '</div>' +
        (img ? '<img src="' + esc(img) + '" alt="" referrerpolicy="no-referrer" onerror="this.style.display=\'none\'">' : '') +
        pills + prog +
      '</div>' +
      '<div class="card-title">' + esc(item.name) + '</div>' +
      '<div class="card-sub">' + esc(sub) + '</div>';
    card._item = item;
    return card;
  }

  function updateHero(container, item) {
    if (!item || (heroItem && heroItem.id === item.id)) return;
    heroItem = item;
    var bg = container.querySelector('#home-hero-bg');
    var logo = container.querySelector('#home-hero-logo');
    var title = container.querySelector('#home-hero-title');
    var meta = container.querySelector('#home-hero-meta');
    var desc = container.querySelector('#home-hero-desc');
    var libBtn = container.querySelector('#hero-lib-btn');
    if (bg) {
      var art = item.background || item.poster || '';
      bg.style.backgroundImage = art ? 'url("' + art.replace(/"/g, '%22') + '")' : 'none';
    }
    if (title && logo) {
      title.textContent = item.name || '';
      title.classList.remove('hidden'); /* always keep a visible title until a real logo loads */
      logo.onerror = function () {
        logo.classList.add('hidden');
        title.classList.remove('hidden');
      };
      logo.onload = function () {
        if (logo.naturalWidth > 0 && logo.naturalHeight > 0) {
          logo.classList.remove('hidden');
          title.classList.add('hidden');
        } else {
          logo.classList.add('hidden');
          title.classList.remove('hidden');
        }
      };
      if (item.logo) {
        logo.classList.add('hidden');
        logo.src = item.logo;
      } else {
        logo.removeAttribute('src');
        logo.classList.add('hidden');
      }
    }
    if (meta) {
      var parts = [];
      if (item.imdbRating) parts.push('<span class="badge badge-rating">★ ' + CS.env.esc(item.imdbRating) + '</span>');
      parts.push('<span class="badge">' + CS.env.esc(item.type === 'series' ? 'Series' : 'Movie') + '</span>');
      if (item.year) parts.push('<span>' + CS.env.esc(item.year) + '</span>');
      if (item.runtime) parts.push('<span>' + CS.env.esc(item.runtime) + '</span>');
      if (item.genres && item.genres.length) parts.push('<span>' + CS.env.esc(item.genres.slice(0, 3).join(' · ')) + '</span>');
      meta.innerHTML = parts.join('');
    }
    if (desc) desc.textContent = item.description || '';
    if (libBtn) {
      var saved = CS.store.inLibrary(item.id);
      libBtn.innerHTML = (saved ? CS.env.ICONS.check : CS.env.ICONS.plus) + (saved ? 'In Library' : 'Add to Library');
    }
  }

  function invalidate() {
    cachedRows = null;
  }

  function mount(container) {
    CS.app.setChrome(true, 'home');
    heroItem = null;

    container.innerHTML =
      '<div class="screen home-screen">' +
        '<div class="hero-backdrop" id="home-hero-bg"></div>' +
        '<div class="hero-vignette"></div>' +
        '<div class="home-scroll" id="home-scroll">' +
          '<section class="hero-content">' +
            '<img id="home-hero-logo" class="hero-logo hidden" alt="">' +
            '<h1 id="home-hero-title" class="hero-title">clouDStremio</h1>' +
            '<div id="home-hero-meta" class="hero-meta"></div>' +
            '<p id="home-hero-desc" class="hero-desc">Loading your catalogs from Cinemeta and installed addons…</p>' +
            '<div class="hero-actions">' +
              '<button class="btn btn-primary focusable" id="hero-play-btn">' + CS.env.ICONS.play + 'Watch Now</button>' +
              '<button class="btn focusable" id="hero-detail-btn">' + CS.env.ICONS.info + 'Details</button>' +
              '<button class="btn focusable" id="hero-lib-btn">' + CS.env.ICONS.plus + 'Add to Library</button>' +
            '</div>' +
          '</section>' +
          '<div class="shelves-wrap" id="home-shelves"></div>' +
        '</div>' +
      '</div>';

    var shelvesWrap = container.querySelector('#home-shelves');
    var scrollEl = container.querySelector('#home-scroll');
    var heroBtns = [
      container.querySelector('#hero-play-btn'),
      container.querySelector('#hero-detail-btn'),
      container.querySelector('#hero-lib-btn')
    ];

    /* Row 0 = hero buttons; Rows 1..N = shelves */
    var shelfNodes = []; /* [{ el, track, cards: [] }] */
    var row = -1; /* -1 = hero, 0..shelfNodes.length-1 = shelves */
    var col = 0;

    function focusCurrent() {
      if (row < 0) {
        col = Math.max(0, Math.min(heroBtns.length - 1, col));
        CS.router.setFocus(heroBtns[col], { noScroll: true });
        scrollEl.scrollTop = 0;
        return;
      }
      var s = shelfNodes[row];
      if (!s || !s.cards.length) return;
      col = Math.max(0, Math.min(s.cards.length - 1, col));
      var card = s.cards[col];
      CS.router.setFocus(card, { noScroll: true });
      /* Horizontal center-ish scroll */
      var left = (card.offsetLeft - s.track.offsetLeft) - 80;
      s.track.scrollLeft = Math.max(0, left);
      /* Vertical scroll keeping shelf comfortably below hero */
      var top = s.el.offsetTop - 260;
      scrollEl.scrollTop = Math.max(0, top);
      if (card._item) updateHero(container, card._item);
    }

    function openItem(item, autoplay) {
      if (!item) return;
      savedRow = row;
      savedCol = col;
      if (autoplay) {
        CS.app.openDetail(item, true);
      } else {
        CS.app.openDetail(item, false);
      }
    }

    heroBtns[0].addEventListener('click', function () {
      if (heroItem) openItem(heroItem, true);
    });
    heroBtns[1].addEventListener('click', function () {
      if (heroItem) openItem(heroItem, false);
    });
    heroBtns[2].addEventListener('click', function () {
      if (!heroItem) return;
      CS.app.toggleLibrary(heroItem);
      var saved = CS.store.inLibrary(heroItem.id);
      heroBtns[2].innerHTML = (saved ? CS.env.ICONS.check : CS.env.ICONS.plus) + (saved ? 'In Library' : 'Add to Library');
    });

    function buildShelves(rows) {
      shelvesWrap.innerHTML = '';
      shelfNodes = [];
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i];
        if (!r.items || !r.items.length) continue;
        var shelf = CS.env.el('section', 'shelf');
        shelf.innerHTML =
          '<div class="shelf-header">' +
            '<h2 class="shelf-title">' + CS.env.esc(r.title) + '</h2>' +
            '<span class="shelf-count">' + r.items.length + '</span>' +
          '</div>';
        var track = CS.env.el('div', 'shelf-track');
        var cards = [];
        for (var j = 0; j < r.items.length; j++) {
          var card = makeCard(r.items[j]);
          (function (it, ri, ci) {
            card.addEventListener('click', function () {
              row = ri;
              col = ci;
              openItem(it, false);
            });
          })(r.items[j], shelfNodes.length, j);
          track.appendChild(card);
          cards.push(card);
        }
        shelf.appendChild(track);
        shelvesWrap.appendChild(shelf);
        shelfNodes.push({ el: shelf, track: track, cards: cards });
      }
      if (!heroItem && shelfNodes.length && shelfNodes[0].cards.length) {
        updateHero(container, shelfNodes[0].cards[0]._item);
      }
      if (savedRow >= 0 && savedRow < shelfNodes.length) {
        row = savedRow;
        col = savedCol;
      } else {
        row = shelfNodes.length ? 0 : -1;
        col = 0;
      }
      focusCurrent();
    }

    function loadData(force) {
      if (force) cachedRows = null;
      var cw = CS.store.getContinueWatching();
      var lib = (CS.store.get().library || []).slice(0, 20).map(function (it) {
        return CS.stremio.normalizeItem({
          id: it._id,
          type: it.type,
          name: it.name,
          poster: it.poster
        }, it.type);
      }).filter(Boolean);

      var rows = [];
      if (cw.length) rows.push({ title: 'Continue Watching', items: cw });
      if (lib.length) rows.push({ title: 'From Your Library', items: lib });

      if (cachedRows && cachedRows.length) {
        buildShelves(rows.concat(cachedRows));
        return;
      }

      var defs = CS.stremio.buildCatalogDefs(CS.store.enabledAddons());
      if (!defs.length && CS.store.DEFAULT_ADDONS) {
        defs = CS.stremio.buildCatalogDefs(CS.store.DEFAULT_ADDONS);
      }
      defs = defs.slice(0, 8);
      if (rows.length) buildShelves(rows);
      else {
        shelvesWrap.innerHTML = '<div class="loading-row"><div class="loading-dot"></div>Loading catalogs…</div>';
      }

      var loaded = [];
      Promise.all(defs.map(function (def, idx) {
        return CS.stremio.fetchCatalog(def).then(function (items) {
          if (items && items.length) {
            loaded[idx] = { title: def.title, items: items.slice(0, 22) };
          }
        }).catch(function (err) {
          console.warn('[home] catalog failed: ' + (def.title || def.id) + ' — ' + (err && err.message ? err.message : ''));
        });
      })).then(function () {
        cachedRows = loaded.filter(Boolean);
        var finalRows = rows.concat(cachedRows);
        if (!finalRows.length) {
          shelvesWrap.innerHTML =
            '<div class="empty-state"><h3>No catalogs available</h3>' +
            '<p>Check your internet connection or add a Stremio addon in Settings.</p>' +
            '<button class="btn btn-primary focusable" id="home-retry">Retry catalogs</button></div>';
          var retry = shelvesWrap.querySelector('#home-retry');
          if (retry) retry.addEventListener('click', function () { loadData(true); });
          return;
        }
        buildShelves(finalRows);
      });
    }

    CS.router.setZone('content');
    CS.router.setContentHandler(function (code) {
      var K = CS.env.KEYS;
      if (code === K.RIGHT) {
        if (row < 0) col = Math.min(heroBtns.length - 1, col + 1);
        else if (shelfNodes[row]) col = Math.min(shelfNodes[row].cards.length - 1, col + 1);
        focusCurrent();
      } else if (code === K.LEFT) {
        if (col === 0) {
          savedRow = row;
          savedCol = col;
          CS.app.focusSidebar('home');
          return;
        }
        col = Math.max(0, col - 1);
        focusCurrent();
      } else if (code === K.DOWN) {
        if (shelfNodes.length && row < shelfNodes.length - 1) {
          row++;
          col = 0;
          focusCurrent();
        }
      } else if (code === K.UP) {
        if (row >= 0) {
          row--;
          col = 0;
          focusCurrent();
        }
      } else if (code === K.ENTER) {
        if (row < 0) heroBtns[col].click();
        else if (shelfNodes[row] && shelfNodes[row].cards[col]) {
          openItem(shelfNodes[row].cards[col]._item, false);
        }
      } else if (code === K.PLAY || code === K.PLAY_PAUSE) {
        if (row >= 0 && shelfNodes[row] && shelfNodes[row].cards[col]) {
          openItem(shelfNodes[row].cards[col]._item, true);
        } else if (heroItem) {
          openItem(heroItem, true);
        }
      } else if (code === K.RETURN || code === K.ESC || code === K.BACK_WEB) {
        CS.app.focusSidebar('home');
      }
    });

    loadData();
  }

  function unmount() { /* no timers */ }

  CS.views = CS.views || {};
  CS.views.home = { mount: mount, unmount: unmount, makeCard: makeCard, invalidate: invalidate };
})(typeof window !== 'undefined' ? window : globalThis);
