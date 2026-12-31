/* clouDStremio Tizen — Streams / Sources Drawer (Addon Tabs + Smart Ranking) */
(function (root) {
  'use strict';
  var CS = root.CS = root.CS || {};

  function open(ctx) {
    var overlay = document.getElementById('overlay-root');
    if (!overlay) return;
    var prevZone = CS.router.getZone();
    var prevFocus = CS.router.getFocus();
    var prevHandler = null;
    var esc = CS.env.esc;

    overlay.classList.add('active');
    overlay.innerHTML =
      '<div class="modal-backdrop" id="streams-backdrop">' +
        '<div class="streams-drawer">' +
          '<div class="drawer-header">' +
            '<div>' +
              '<div class="drawer-title">Sources</div>' +
              '<div class="drawer-sub">' + esc(ctx.name + (ctx.episodeTitle ? ' · ' + ctx.episodeTitle : '')) + '</div>' +
            '</div>' +
            '<button class="btn btn-sm btn-ghost focusable" id="streams-close">Close</button>' +
          '</div>' +
          '<div class="pill-bar" id="streams-tabs"></div>' +
          '<div class="stream-list" id="streams-list">' +
            '<div class="loading-row"><div class="loading-dot"></div>Querying installed addons…</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    var tabsEl = overlay.querySelector('#streams-tabs');
    var listEl = overlay.querySelector('#streams-list');
    var closeBtn = overlay.querySelector('#streams-close');

    var allStreams = [];
    var addonNames = ['All'];
    var activeTab = 'All';
    var tabBtns = [];
    var rowNodes = [];
    var zone = 'list';
    var tIdx = 0;
    var rIdx = 0;
    var closed = false;

    function close() {
      if (closed) return;
      closed = true;
      overlay.innerHTML = '';
      overlay.classList.remove('active');
      CS.router.setOverlayHandler(null);
      CS.router.setZone(prevZone || 'content');
      if (prevFocus) CS.router.setFocus(prevFocus, { noScroll: true });
    }

    function playStream(stream, allPlayable) {
      if (!stream.meta.playable) {
        CS.env.toast('Direct HTTP/HLS stream required on Tizen Web App (P2P/magnet needs a debrid addon).', 3800);
        return;
      }
      var idx = allPlayable.indexOf(stream);
      var queue = idx >= 0 ? allPlayable.slice(idx) : [stream];
      close();
      CS.views.playerView.open(ctx, queue);
    }

    var BADGE_CLASSES = {
      1: 'badge-res', 2: 'badge-hdr', 3: 'badge-codec',
      4: 'badge-audio', 5: 'badge-lang', 6: 'badge-size', 7: 'badge-source'
    };

    function qualityBadge(q) {
      if (!q) return '';
      var cls = q === '4K' ? 'badge-4k' : (q === '1080p' ? 'badge-hd' : '');
      return '<span class="badge ' + cls + '">' + esc(q) + '</span>';
    }

    function renderTabs() {
      tabsEl.innerHTML = '';
      tabBtns = [];
      addonNames.forEach(function (name, i) {
        var b = CS.env.el('button', 'pill focusable' + (name === activeTab ? ' active' : ''), esc(name));
        b.addEventListener('click', function () {
          activeTab = name;
          tIdx = i;
          rIdx = 0;
          renderTabs();
          renderList();
        });
        tabsEl.appendChild(b);
        tabBtns.push(b);
      });
    }

    function renderList() {
      var filtered = activeTab === 'All' ? allStreams : allStreams.filter(function (s) { return s.addonName === activeTab; });
      var playable = allStreams.filter(function (s) { return s.meta.playable; });
      listEl.innerHTML = '';
      rowNodes = [];
      if (!filtered.length) {
        listEl.innerHTML = '<div class="empty-state"><h3>No streams found</h3><p>Install or enable a streaming addon (such as Ayzaanflix, Torrentio+Debrid, or Comet) in Settings.</p></div>';
        return;
      }
      filtered.forEach(function (s, idx) {
        var row = CS.env.el('div', 'stream-row focusable' + (s.meta.playable ? '' : ' unplayable'));
        var tagHtml = '';
        var badges = (s.meta.badges && s.meta.badges.length) ? s.meta.badges :
          (s.meta.tags || []).map(function (t) { return { label: t, kind: 2 }; });
        badges.forEach(function (b) {
          tagHtml += '<span class="badge ' + (BADGE_CLASSES[b.kind] || '') + '">' + esc(b.label) + '</span>';
        });
        if (s.meta.isMagnet) tagHtml += '<span class="badge badge-audio">Magnet (needs Debrid)</span>';
        if (s.meta.seeds) tagHtml += '<span class="badge badge-size">▲ ' + s.meta.seeds + '</span>';

        row.innerHTML =
          '<div class="stream-left">' +
            '<div class="stream-addon">' + esc(s.addonName) + '</div>' +
            '<div class="stream-quality">' + qualityBadge(s.meta.quality) + '</div>' +
          '</div>' +
          '<div class="stream-main">' +
            '<div class="stream-title">' + esc(s.title) + '</div>' +
            '<div class="stream-tags">' + tagHtml + '</div>' +
          '</div>';
        row.addEventListener('click', function () {
          rIdx = idx;
          playStream(s, playable);
        });
        listEl.appendChild(row);
        rowNodes.push(row);
      });
      if (rowNodes.length && zone === 'list') {
        rIdx = Math.min(rIdx, rowNodes.length - 1);
        CS.router.setFocus(rowNodes[rIdx]);
      }
    }

    function applyFocus() {
      if (zone === 'close') CS.router.setFocus(closeBtn);
      else if (zone === 'tabs' && tabBtns[tIdx]) CS.router.setFocus(tabBtns[tIdx]);
      else if (zone === 'list' && rowNodes[rIdx]) CS.router.setFocus(rowNodes[rIdx]);
      else CS.router.setFocus(closeBtn);
    }

    closeBtn.addEventListener('click', close);
    overlay.querySelector('#streams-backdrop').addEventListener('click', function (e) {
      if (e.target.id === 'streams-backdrop') close();
    });

    CS.router.setZone('overlay');
    CS.router.setFocus(closeBtn);
    CS.router.setOverlayHandler(function (code) {
      var K = CS.env.KEYS;
      if (code === K.RETURN || code === K.ESC || code === K.BACK_WEB) { close(); return; }
      if (zone === 'close') {
        if (code === K.DOWN) { zone = tabBtns.length ? 'tabs' : 'list'; applyFocus(); }
        else if (code === K.ENTER) close();
        return;
      }
      if (zone === 'tabs') {
        if (code === K.RIGHT) { tIdx = Math.min(tabBtns.length - 1, tIdx + 1); applyFocus(); }
        else if (code === K.LEFT) { tIdx = Math.max(0, tIdx - 1); applyFocus(); }
        else if (code === K.UP) { zone = 'close'; applyFocus(); }
        else if (code === K.DOWN && rowNodes.length) { zone = 'list'; rIdx = 0; applyFocus(); }
        else if (code === K.ENTER && tabBtns[tIdx]) tabBtns[tIdx].click();
        return;
      }
      if (code === K.DOWN) { rIdx = Math.min(rowNodes.length - 1, rIdx + 1); applyFocus(); }
      else if (code === K.UP) {
        if (rIdx > 0) { rIdx--; applyFocus(); }
        else { zone = tabBtns.length ? 'tabs' : 'close'; applyFocus(); }
      } else if (code === K.ENTER && rowNodes[rIdx]) {
        rowNodes[rIdx].click();
      }
    });

    function mergeParts() {
      if (closed || ctx.autoPick) return;
      var flat = [];
      Object.keys(parts).forEach(function (name) {
        var list = parts[name] || [];
        for (var i = 0; i < list.length; i++) flat.push(list[i]);
      });
      allStreams = CS.stremio.rankStreams(flat);
      var seen = {};
      addonNames = ['All'];
      allStreams.forEach(function (s) {
        if (!seen[s.addonName]) { seen[s.addonName] = true; addonNames.push(s.addonName); }
      });
      renderTabs();
      renderList();
    }

    function enrichSizes() {
      var candidates = allStreams.filter(function (s) {
        return s.meta.playable && !s.meta.size && !s.meta.isHls && !/\.mpd(\?|$)/i.test(s.url);
      }).slice(0, 5);
      if (!candidates.length) return;
      Promise.all(candidates.map(function (s) {
        var reqH = (s.behaviorHints && s.behaviorHints.proxyHeaders && s.behaviorHints.proxyHeaders.request) || {};
        return CS.stremio.headContentLength(s.url, reqH, 2500).then(function (bytes) {
          if (!bytes || closed) return;
          s.meta.sizeBytes = bytes;
          s.meta.size = CS.stremio.formatSize(bytes);
          s.meta.badges = (s.meta.badges || []).filter(function (b) { return b.kind !== 6; });
          s.meta.badges.push({ label: s.meta.size, kind: 6 });
        });
      })).then(function () { if (!closed && !ctx.autoPick) renderList(); });
    }

    var parts = {};
    CS.stremio.fetchStreams(ctx.type || 'movie', ctx.videoId || ctx.id, CS.store.enabledAddons(), function (list, name) {
      if (closed) return;
      parts[name] = list || [];
      mergeParts(); /* paint each addon/provider batch as soon as it lands */
    }).then(function (streams) {
      if (closed) return;
      allStreams = streams || [];
      var seen = {};
      addonNames = ['All'];
      allStreams.forEach(function (s) {
        if (!seen[s.addonName]) { seen[s.addonName] = true; addonNames.push(s.addonName); }
      });
      var playable = allStreams.filter(function (s) { return s.meta.playable; });
      if (ctx.autoPick && playable.length) {
        playStream(playable[0], playable);
        return;
      }
      if (ctx.autoPick && !playable.length) {
        CS.env.toast('No direct playable streams returned — check Sources', 3200);
      }
      renderTabs();
      renderList();
      enrichSizes();
    }).catch(function () {
      if (closed) return;
      listEl.innerHTML = '<div class="empty-state"><h3>Failed to load streams</h3><p>Check your connection or addon URLs.</p></div>';
    });
  }

  CS.views = CS.views || {};
  CS.views.streams = { open: open };
})(typeof window !== 'undefined' ? window : globalThis);
