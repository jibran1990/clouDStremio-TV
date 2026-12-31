/* clouDStremio Tizen — Title Detail Screen (Movie & Series / Seasons / Episodes) */
(function (root) {
  'use strict';
  var CS = root.CS = root.CS || {};

  function mount(container, params) {
    params = params || {};
    var item = params.item || {};
    var autoplay = !!params.autoplay;
    var esc = CS.env.esc;

    CS.app.setChrome(true, null);

    var bg = item.background || item.poster || '';
    container.innerHTML =
      '<div class="screen">' +
        '<div class="detail-backdrop" id="det-bg" style="background-image:' + (bg ? 'url(\'' + bg.replace(/'/g, '%27') + '\')' : 'none') + '"></div>' +
        '<div class="detail-vignette"></div>' +
        '<div class="detail-scroll" id="det-scroll">' +
          '<div class="detail-top">' +
            '<div class="detail-poster">' +
              (item.poster ? '<img src="' + esc(item.poster) + '" alt="" onerror="this.style.display=\'none\'">' : '') +
            '</div>' +
            '<div class="detail-info">' +
              '<img id="det-logo" class="detail-logo hidden" alt="">' +
              '<h1 id="det-title" class="detail-title">' + esc(item.name || item.id) + '</h1>' +
              '<div id="det-meta" class="detail-meta"></div>' +
              '<p id="det-desc" class="detail-desc">' + esc(item.description || 'Loading details…') + '</p>' +
              '<div id="det-credits" class="detail-credits"></div>' +
              '<div class="detail-actions" id="det-actions"></div>' +
            '</div>' +
          '</div>' +
          '<div id="det-series" class="hidden">' +
            '<div class="pill-bar" id="det-seasons"></div>' +
            '<div class="episode-list" id="det-episodes"></div>' +
          '</div>' +
        '</div>' +
      '</div>';

    var scrollEl = container.querySelector('#det-scroll');
    var logoEl = container.querySelector('#det-logo');
    var titleEl = container.querySelector('#det-title');
    var metaEl = container.querySelector('#det-meta');
    var descEl = container.querySelector('#det-desc');
    var creditsEl = container.querySelector('#det-credits');
    var actionsEl = container.querySelector('#det-actions');
    var seriesEl = container.querySelector('#det-series');
    var seasonsEl = container.querySelector('#det-seasons');
    var episodesEl = container.querySelector('#det-episodes');
    var bgEl = container.querySelector('#det-bg');

    var fullMeta = item;
    var videos = [];
    var seasonList = [];
    var currentSeason = 1;
    var zone = 'actions'; /* 'actions' | 'seasons' | 'episodes' */
    var actionBtns = [];
    var seasonBtns = [];
    var epRows = [];
    var aIdx = 0, sIdx = 0, eIdx = 0;

    function getTargetVideo() {
      if (item.type !== 'series') return { id: item.id, title: item.name, epTitle: '' };
      var sorted = videos.slice().sort(function (a, b) {
        return ((a.season || 0) - (b.season || 0)) || ((a.episode || 0) - (b.episode || 0));
      });
      /* Prefer resume videoId or first unwatched episode */
      if (item.videoId) {
        var matched = sorted.filter(function (v) { return v.id === item.videoId; })[0];
        if (matched) return { id: matched.id, title: item.name, epTitle: 'S' + matched.season + 'E' + matched.episode + ' · ' + (matched.name || matched.title || ''), video: matched };
      }
      var nextUnwatched = sorted.filter(function (v) { return (v.season || 0) > 0 && !CS.store.isWatched(v.id); })[0] || sorted[0];
      if (!nextUnwatched) return { id: item.id, title: item.name, epTitle: '' };
      return {
        id: nextUnwatched.id,
        title: item.name,
        epTitle: 'S' + (nextUnwatched.season || 1) + 'E' + (nextUnwatched.episode || 1) + ' · ' + (nextUnwatched.name || nextUnwatched.title || ''),
        video: nextUnwatched
      };
    }

    function openStreams(vid, epTitle, epObj, autoPick) {
      var seasonEps = videos.filter(function (v) { return (v.season || 0) === (epObj ? epObj.season : currentSeason); })
        .sort(function (a, b) { return (a.episode || 0) - (b.episode || 0); });
      var nextEp = null;
      if (epObj) {
        var pos = -1;
        for (var i = 0; i < videos.length; i++) {
          if (videos[i].id === epObj.id) { pos = i; break; }
        }
        if (pos >= 0 && pos + 1 < videos.length) nextEp = videos[pos + 1];
      }
      CS.views.streams.open({
        id: item.id,
        videoId: vid,
        type: item.type || 'movie',
        name: fullMeta.name || item.name,
        episodeTitle: epTitle || '',
        poster: fullMeta.poster || item.poster,
        background: fullMeta.background || item.background,
        autoPick: !!autoPick,
        nextEpisode: nextEp,
        seasonEpisodes: seasonEps
      });
    }

    function renderActions() {
      actionsEl.innerHTML = '';
      var target = getTargetVideo();
      var prog = CS.store.getProgress(target.id);
      var saved = CS.store.inLibrary(item.id);
      var watched = CS.store.isWatched(target.id);

      var playLabel = prog && prog.pct > 0.02 && prog.pct < 0.94
        ? ('Resume · ' + CS.env.formatTime(prog.time))
        : (item.type === 'series' && target.epTitle ? 'Play ' + target.epTitle.split(' · ')[0] : 'Play Best Stream');

      var bPlay = CS.env.el('button', 'btn btn-primary focusable', CS.env.ICONS.play + esc(playLabel));
      bPlay.addEventListener('click', function () {
        openStreams(target.id, target.epTitle, target.video, true);
      });

      var bSrc = CS.env.el('button', 'btn focusable', CS.env.ICONS.list + 'Sources');
      bSrc.addEventListener('click', function () {
        openStreams(target.id, target.epTitle, target.video, false);
      });

      var bLib = CS.env.el('button', 'btn focusable', (saved ? CS.env.ICONS.check : CS.env.ICONS.plus) + (saved ? 'In Library' : 'Add to Library'));
      bLib.addEventListener('click', function () {
        CS.app.toggleLibrary(fullMeta);
        renderActions();
        if (zone === 'actions') applyFocus();
      });

      var bWatch = CS.env.el('button', 'btn btn-ghost focusable', (watched ? 'Watched' : 'Mark Watched'));
      bWatch.addEventListener('click', function () {
        CS.store.setWatched(target.id, !watched);
        renderActions();
        if (item.type === 'series') renderEpisodes();
        if (zone === 'actions') applyFocus();
      });

      actionsEl.appendChild(bPlay);
      actionsEl.appendChild(bSrc);
      actionsEl.appendChild(bLib);
      actionsEl.appendChild(bWatch);
      actionBtns = [bPlay, bSrc, bLib, bWatch];
    }

    function renderMeta(m) {
      fullMeta = Object.assign({}, item, m || {});
      titleEl.textContent = fullMeta.name || item.name || item.id;
      var bgUrl = fullMeta.background || fullMeta.poster || '';
      if (bgUrl) bgEl.style.backgroundImage = 'url("' + bgUrl.replace(/"/g, '%22') + '")';
      if (fullMeta.logo) {
        logoEl.src = fullMeta.logo;
        logoEl.classList.remove('hidden');
        titleEl.classList.add('hidden');
        logoEl.onerror = function () {
          logoEl.classList.add('hidden');
          titleEl.classList.remove('hidden');
        };
      }
      var parts = [];
      if (fullMeta.imdbRating) parts.push('<span class="badge badge-rating">★ ' + esc(fullMeta.imdbRating) + '</span>');
      parts.push('<span class="badge">' + esc(fullMeta.type === 'series' ? 'Series' : 'Movie') + '</span>');
      if (fullMeta.releaseInfo || fullMeta.year) parts.push('<span>' + esc(fullMeta.releaseInfo || fullMeta.year) + '</span>');
      if (fullMeta.runtime) parts.push('<span>' + esc(fullMeta.runtime) + '</span>');
      var genres = fullMeta.genres || fullMeta.genre || [];
      if (Array.isArray(genres) && genres.length) parts.push('<span>' + esc(genres.slice(0, 4).join(' · ')) + '</span>');
      metaEl.innerHTML = parts.join('');
      descEl.textContent = fullMeta.description || '';
      var cr = [];
      if (Array.isArray(fullMeta.director) && fullMeta.director.length) {
        cr.push('<strong>Director:</strong> ' + esc(fullMeta.director.slice(0, 3).join(', ')));
      }
      if (Array.isArray(fullMeta.cast) && fullMeta.cast.length) {
        cr.push('<strong>Cast:</strong> ' + esc(fullMeta.cast.slice(0, 6).join(', ')));
      }
      creditsEl.innerHTML = cr.join('<br>');
    }

    function renderSeasons() {
      seasonsEl.innerHTML = '';
      seasonBtns = [];
      seasonList.forEach(function (sn, i) {
        var label = sn === 0 ? 'Specials' : ('Season ' + sn);
        var b = CS.env.el('button', 'pill focusable' + (sn === currentSeason ? ' active' : ''), label);
        b.addEventListener('click', function () {
          currentSeason = sn;
          sIdx = i;
          eIdx = 0;
          renderSeasons();
          renderEpisodes();
        });
        seasonsEl.appendChild(b);
        seasonBtns.push(b);
      });
    }

    function renderEpisodes() {
      episodesEl.innerHTML = '';
      epRows = [];
      var blurSpoilers = !!CS.store.get().settings.spoilerBlur;
      var eps = videos.filter(function (v) { return (v.season || 0) === currentSeason; })
        .sort(function (a, b) { return (a.episode || 0) - (b.episode || 0); });
      eps.forEach(function (v, idx) {
        var watched = CS.store.isWatched(v.id);
        var prog = CS.store.getProgress(v.id);
        var hideSpoiler = blurSpoilers && !watched && (!prog || prog.pct < 0.05);
        var epTitle = v.name || v.title || ('Episode ' + (v.episode || idx + 1));
        var row = CS.env.el('div', 'episode-row focusable');
        var thumb = v.thumbnail || fullMeta.background || '';
        var progBar = (prog && prog.pct > 0.02)
          ? '<div class="card-progress"><div class="card-progress-fill" style="width:' + Math.min(100, Math.round(prog.pct * 100)) + '%"></div></div>'
          : '';
        row.innerHTML =
          '<div class="episode-thumb' + (hideSpoiler ? ' spoiler' : '') + '">' +
            (thumb ? '<img src="' + esc(thumb) + '" alt="" referrerpolicy="no-referrer" onerror="this.style.display=\'none\'">' : '') +
            progBar +
          '</div>' +
          '<div class="episode-body">' +
            '<div class="episode-head">' +
              '<span class="episode-num">S' + (v.season || 0) + 'E' + (v.episode || idx + 1) + '</span>' +
              '<span class="episode-name">' + esc(epTitle) + '</span>' +
              (watched ? '<span class="episode-watched">✓ WATCHED</span>' : '') +
            '</div>' +
            '<div class="episode-overview' + (hideSpoiler ? ' spoiler' : '') + '">' +
              esc(hideSpoiler ? 'Synopsis hidden to prevent spoilers (disable in Settings).' : (v.overview || v.description || '')) +
            '</div>' +
          '</div>';
        row.addEventListener('click', function () {
          eIdx = idx;
          openStreams(v.id, 'S' + (v.season || 0) + 'E' + (v.episode || idx + 1) + ' · ' + epTitle, v, false);
        });
        episodesEl.appendChild(row);
        epRows.push(row);
      });
    }

    function applyFocus() {
      if (zone === 'actions' && actionBtns[aIdx]) {
        CS.router.setFocus(actionBtns[aIdx], { noScroll: true });
        scrollEl.scrollTop = 0;
      } else if (zone === 'seasons' && seasonBtns[sIdx]) {
        CS.router.setFocus(seasonBtns[sIdx]);
      } else if (zone === 'episodes' && epRows[eIdx]) {
        CS.router.setFocus(epRows[eIdx]);
      }
    }

    CS.router.setZone('content');
    CS.router.setContentHandler(function (code) {
      var K = CS.env.KEYS;
      if (zone === 'actions') {
        if (code === K.RIGHT) { aIdx = Math.min(actionBtns.length - 1, aIdx + 1); applyFocus(); }
        else if (code === K.LEFT) {
          if (aIdx === 0) { CS.app.back(); return; }
          aIdx--; applyFocus();
        } else if (code === K.DOWN && seasonBtns.length) { zone = 'seasons'; applyFocus(); }
        else if (code === K.ENTER && actionBtns[aIdx]) actionBtns[aIdx].click();
        else if (code === K.RETURN || code === K.ESC || code === K.BACK_WEB) CS.app.back();
        return;
      }
      if (zone === 'seasons') {
        if (code === K.RIGHT) { sIdx = Math.min(seasonBtns.length - 1, sIdx + 1); applyFocus(); }
        else if (code === K.LEFT) {
          if (sIdx === 0) { CS.app.back(); return; }
          sIdx--; applyFocus();
        } else if (code === K.UP) { zone = 'actions'; applyFocus(); }
        else if (code === K.DOWN && epRows.length) { zone = 'episodes'; eIdx = 0; applyFocus(); }
        else if (code === K.ENTER && seasonBtns[sIdx]) seasonBtns[sIdx].click();
        else if (code === K.RETURN || code === K.ESC || code === K.BACK_WEB) CS.app.back();
        return;
      }
      if (code === K.DOWN) {
        if (eIdx < epRows.length - 1) { eIdx++; applyFocus(); }
      } else if (code === K.UP) {
        if (eIdx > 0) { eIdx--; applyFocus(); }
        else { zone = 'seasons'; applyFocus(); }
      } else if (code === K.ENTER && epRows[eIdx]) {
        epRows[eIdx].click();
      } else if (code === K.LEFT || code === K.RETURN || code === K.ESC || code === K.BACK_WEB) {
        if (code === K.LEFT) { zone = 'seasons'; applyFocus(); }
        else CS.app.back();
      }
    });

    renderMeta(item);
    renderActions();
    applyFocus();

    CS.stremio.fetchMeta(item.type || 'movie', item.id, CS.store.enabledAddons())
      .then(function (m) {
        renderMeta(m);
        if (Array.isArray(m.videos) && m.videos.length) {
          videos = m.videos.slice().sort(function (a, b) {
            return ((a.season || 0) - (b.season || 0)) || ((a.episode || 0) - (b.episode || 0));
          });
          var map = {};
          videos.forEach(function (v) { map[v.season || 0] = true; });
          seasonList = Object.keys(map).map(Number).sort(function (a, b) {
            if (a === 0) return 1;
            if (b === 0) return -1;
            return a - b;
          });
          if (seasonList.length) {
            currentSeason = seasonList[0];
            sIdx = 0;
            seriesEl.classList.remove('hidden');
            renderSeasons();
            renderEpisodes();
          }
        }
        renderActions();
        if (zone === 'actions') applyFocus();
        if (autoplay) {
          var t = getTargetVideo();
          openStreams(t.id, t.epTitle, t.video, true);
        }
      }).catch(function () {
        if (autoplay) {
          openStreams(item.id, '', null, true);
        }
      });
  }

  function unmount() {}

  CS.views = CS.views || {};
  CS.views.detail = { mount: mount, unmount: unmount };
})(typeof window !== 'undefined' ? window : globalThis);
