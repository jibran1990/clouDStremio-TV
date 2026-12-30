/* clouDStremio Tizen — Fullscreen Player OSD, Subtitles, Tracks & Next-Episode Card */
(function (root) {
  'use strict';
  var CS = root.CS = root.CS || {};

  var SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
  var ASPECTS = ['LETTER_BOX', 'FULL_SCREEN', 'ZOOM'];
  var ASPECT_LABELS = { LETTER_BOX: 'Fit', FULL_SCREEN: 'Fill', ZOOM: 'Zoom' };

  function open(ctx, queue) {
    var overlay = document.getElementById('overlay-root');
    var subLayer = document.getElementById('subtitle-layer');
    var subText = document.getElementById('subtitle-text');
    if (!overlay) return;

    var esc = CS.env.esc;
    var settings = CS.store.get().settings;
    var qIdx = 0;
    var osdTimer = null;
    var saveTimer = null;
    var nextTimer = null;
    var nextShown = false;
    var closed = false;
    var osdVisible = true;
    var drawerMode = null; /* 'audio' | 'subs' | null */
    var drawerItems = [];
    var dIdx = 0;

    var externalSubs = [];
    var activeSubCues = [];
    var activeSubId = 'off';
    var subOffset = 0;

    var aspectIdx = Math.max(0, ASPECTS.indexOf(settings.displayMode || 'LETTER_BOX'));
    var speedIdx = Math.max(0, SPEEDS.indexOf(settings.playbackSpeed || 1));

    overlay.classList.add('active');
    overlay.innerHTML =
      '<div class="player-osd" id="p-osd">' +
        '<div class="osd-top">' +
          '<div>' +
            '<div class="osd-title" id="p-title">' + esc(ctx.name) + '</div>' +
            '<div class="osd-sub" id="p-sub">' + esc(ctx.episodeTitle || '') + '</div>' +
          '</div>' +
          '<div class="osd-right-info">' +
            '<div class="osd-clock" id="p-clock"></div>' +
            '<div class="osd-ends" id="p-ends"></div>' +
          '</div>' +
        '</div>' +
        '<div class="player-spinner" id="p-spinner">' +
          '<div class="spinner-ring"></div>' +
          '<div class="player-spinner-label" id="p-spin-label">Loading stream…</div>' +
        '</div>' +
        '<div class="osd-bottom">' +
          '<div class="osd-progress-wrap">' +
            '<div class="osd-bar">' +
              '<div class="osd-bar-fill" id="p-fill" style="width:0%"></div>' +
              '<div class="osd-thumb" id="p-thumb" style="left:0%"></div>' +
            '</div>' +
          '</div>' +
          '<div class="osd-times">' +
            '<span id="p-cur">0:00</span>' +
            '<span id="p-dur">0:00</span>' +
          '</div>' +
          '<div class="osd-controls" id="p-controls">' +
            '<button class="osd-btn icon-only focusable" id="p-rw" title="Rewind">' + CS.env.ICONS.rw + '</button>' +
            '<button class="osd-btn icon-only focusable" id="p-toggle" title="Play/Pause">' + CS.env.ICONS.pause + '</button>' +
            '<button class="osd-btn icon-only focusable" id="p-ff" title="Forward">' + CS.env.ICONS.ff + '</button>' +
            '<button class="osd-btn focusable" id="p-speed">' + SPEEDS[speedIdx] + 'x</button>' +
            '<button class="osd-btn focusable" id="p-aspect">' + ASPECT_LABELS[ASPECTS[aspectIdx]] + '</button>' +
            '<button class="osd-btn focusable" id="p-audio">' + CS.env.ICONS.audio + 'Audio</button>' +
            '<button class="osd-btn focusable" id="p-subs">' + CS.env.ICONS.subs + 'Subtitles</button>' +
            '<div class="osd-spacer"></div>' +
            (ctx.nextEpisode ? '<button class="osd-btn focusable" id="p-next">' + CS.env.ICONS.next + 'Next Ep</button>' : '') +
            '<button class="osd-btn focusable" id="p-sources">' + CS.env.ICONS.list + 'Sources</button>' +
            '<button class="osd-btn icon-only focusable" id="p-stop" title="Stop">' + CS.env.ICONS.stop + '</button>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div id="p-drawer" class="hidden"></div>' +
      '<div id="p-next-card" class="next-ep-card hidden"></div>';

    var osdEl = overlay.querySelector('#p-osd');
    var spinnerEl = overlay.querySelector('#p-spinner');
    var spinLabel = overlay.querySelector('#p-spin-label');
    var fillEl = overlay.querySelector('#p-fill');
    var thumbEl = overlay.querySelector('#p-thumb');
    var curEl = overlay.querySelector('#p-cur');
    var durEl = overlay.querySelector('#p-dur');
    var clockEl = overlay.querySelector('#p-clock');
    var endsEl = overlay.querySelector('#p-ends');
    var toggleBtn = overlay.querySelector('#p-toggle');
    var speedBtn = overlay.querySelector('#p-speed');
    var aspectBtn = overlay.querySelector('#p-aspect');
    var drawerEl = overlay.querySelector('#p-drawer');
    var nextCardEl = overlay.querySelector('#p-next-card');

    var btns = Array.prototype.slice.call(overlay.querySelectorAll('#p-controls .osd-btn'));
    var bIdx = Math.max(0, btns.indexOf(toggleBtn));

    function applySubStyle() {
      if (!subText) return;
      subText.style.fontSize = (settings.subSize || 42) + 'px';
      subText.style.color = settings.subColor || '#ffffff';
      subText.style.background = 'rgba(0,0,0,' + (settings.subBgOpacity != null ? settings.subBgOpacity : 0.55) + ')';
    }
    applySubStyle();

    function showOsd(keep) {
      osdVisible = true;
      osdEl.classList.remove('osd-hidden');
      if (osdTimer) clearTimeout(osdTimer);
      if (!keep && CS.player.getState().playing && !drawerMode) {
        osdTimer = setTimeout(function () {
          if (!closed && CS.player.getState().playing && !drawerMode) {
            osdVisible = false;
            osdEl.classList.add('osd-hidden');
          }
        }, 4200);
      }
    }

    function updateClockAndEnds() {
      var st = CS.player.getState();
      clockEl.textContent = CS.env.formatClock(new Date(), settings.use24h);
      if (st.duration > st.currentTime && st.duration > 30) {
        var endDate = new Date(Date.now() + (st.duration - st.currentTime) * 1000);
        endsEl.textContent = 'Ends ' + CS.env.formatClock(endDate, settings.use24h);
      } else {
        endsEl.textContent = '';
      }
    }

    function updateTimeUi(cur, dur) {
      curEl.textContent = CS.env.formatTime(cur);
      durEl.textContent = CS.env.formatTime(dur);
      var pct = dur > 0 ? Math.min(100, Math.max(0, (cur / dur) * 100)) : 0;
      fillEl.style.width = pct + '%';
      thumbEl.style.left = pct + '%';
      updateClockAndEnds();

      if (activeSubCues.length && subLayer && subText) {
        var cue = CS.stremio.findCue(activeSubCues, cur + subOffset);
        if (cue) {
          subText.textContent = cue;
          subLayer.classList.remove('hidden');
        } else {
          subLayer.classList.add('hidden');
        }
      }

      if (ctx.nextEpisode && settings.autoPlayNext && dur > 120 && !nextShown && cur >= dur - 28) {
        showNextEpisodeCard();
      }
    }

    function saveProgress() {
      var st = CS.player.getState();
      if (st.duration > 20 && st.currentTime > 5) {
        CS.store.setProgress(ctx.videoId || ctx.id, st.currentTime, st.duration, ctx);
      }
    }

    function showNextEpisodeCard() {
      if (nextShown || !ctx.nextEpisode) return;
      nextShown = true;
      var ep = ctx.nextEpisode;
      var secs = 12;
      nextCardEl.classList.remove('hidden');
      nextCardEl.innerHTML =
        '<div class="next-ep-label">Up Next in <span id="p-next-sec">' + secs + '</span>s</div>' +
        '<div class="next-ep-title">S' + (ep.season || 1) + 'E' + (ep.episode || 1) + ' · ' + esc(ep.name || ep.title || 'Next Episode') + '</div>' +
        '<div style="font-size:16px;color:var(--text-dim);">Press OK to play now · Back to cancel</div>';
      nextTimer = setInterval(function () {
        secs--;
        var sp = nextCardEl.querySelector('#p-next-sec');
        if (sp) sp.textContent = String(Math.max(0, secs));
        if (secs <= 0) {
          clearInterval(nextTimer);
          nextTimer = null;
          playNextEpisode();
        }
      }, 1000);
    }

    function playNextEpisode() {
      var ep = ctx.nextEpisode;
      if (!ep) return;
      cleanup();
      CS.views.streams.open({
        id: ctx.id,
        videoId: ep.id,
        type: 'series',
        name: ctx.name,
        episodeTitle: 'S' + (ep.season || 1) + 'E' + (ep.episode || 1) + ' · ' + (ep.name || ep.title || ''),
        poster: ctx.poster,
        background: ctx.background,
        autoPick: true,
        nextEpisode: null
      });
    }

    function openDrawer(mode) {
      drawerMode = mode;
      showOsd(true);
      var st = CS.player.getState();
      var html = '<div class="track-drawer"><div class="drawer-title">' + (mode === 'audio' ? 'Audio Track' : 'Subtitles') + '</div><div class="track-list" id="p-track-list"></div></div>';
      drawerEl.className = '';
      drawerEl.innerHTML = html;
      var listEl = drawerEl.querySelector('#p-track-list');
      drawerItems = [];
      dIdx = 0;

      if (mode === 'audio') {
        var tracks = st.audioTracks || [];
        if (!tracks.length) {
          listEl.innerHTML = '<div style="color:var(--text-dim);padding:20px 0;">Default audio track (no alternate embedded tracks detected).</div>';
        } else {
          tracks.forEach(function (t, i) {
            var item = CS.env.el('div', 'track-item focusable' + (st.selectedAudio === t.index ? ' selected' : ''), '<span>' + esc(t.label) + '</span><span>' + (st.selectedAudio === t.index ? '✓' : '') + '</span>');
            item.addEventListener('click', function () {
              CS.player.selectAudio(t.index);
              closeDrawer();
            });
            listEl.appendChild(item);
            drawerItems.push(item);
            if (st.selectedAudio === t.index) dIdx = i;
          });
        }
      } else {
        var options = [{ id: 'off', label: 'Off', kind: 'off' }];
        (st.textTracks || []).forEach(function (t) {
          options.push({ id: 'emb_' + t.index, index: t.index, label: t.label, kind: 'embedded' });
        });
        externalSubs.forEach(function (sub, i) {
          options.push({ id: 'ext_' + i, url: sub.url, label: sub.label, kind: 'external' });
        });
        options.forEach(function (opt, i) {
          var sel = activeSubId === opt.id;
          var item = CS.env.el('div', 'track-item focusable' + (sel ? ' selected' : ''), '<span>' + esc(opt.label) + '</span><span>' + (sel ? '✓' : '') + '</span>');
          item.addEventListener('click', function () {
            activeSubId = opt.id;
            if (opt.kind === 'off') {
              activeSubCues = [];
              CS.player.selectText(-1);
              subLayer.classList.add('hidden');
            } else if (opt.kind === 'embedded') {
              activeSubCues = [];
              subLayer.classList.add('hidden');
              CS.player.selectText(opt.index);
            } else {
              CS.player.selectText(-1);
              CS.env.toast('Loading subtitle…', 1600);
              CS.stremio.httpText(opt.url, 10000).then(function (txt) {
                activeSubCues = CS.stremio.parseSrt(txt);
                CS.env.toast('Subtitle loaded (' + activeSubCues.length + ' lines)');
              }).catch(function () {
                CS.env.toast('Could not load subtitle file');
              });
            }
            closeDrawer();
          });
          listEl.appendChild(item);
          drawerItems.push(item);
          if (sel) dIdx = i;
        });
      }

      if (drawerItems.length) CS.router.setFocus(drawerItems[dIdx]);
    }

    function closeDrawer() {
      drawerMode = null;
      drawerEl.className = 'hidden';
      drawerEl.innerHTML = '';
      CS.router.setFocus(btns[bIdx], { noScroll: true });
      showOsd(false);
    }

    function startAt(idx) {
      qIdx = idx;
      var s = queue[qIdx];
      if (!s || !s.url) { close(); return; }
      spinnerEl.classList.remove('hidden');
      spinLabel.textContent = (qIdx > 0 ? 'Trying backup stream… ' : 'Loading ') + (s.meta.quality || '') + ' ' + s.addonName;
      var prog = settings.resumePlayback ? CS.store.getProgress(ctx.videoId || ctx.id) : null;
      var startTime = (prog && prog.pct > 0.02 && prog.pct < 0.94) ? prog.time : 0;

      /* Seed embedded stream.subtitles immediately */
      if (Array.isArray(s.subtitles) && s.subtitles.length) {
        externalSubs = s.subtitles.filter(function (x) { return x && x.url; }).map(function (x) {
          return { lang: x.lang || 'sub', label: (x.lang || 'Sub').toUpperCase() + ' · Stream', url: x.url };
        }).concat(externalSubs);
      }

      CS.player.open(s.url, {
        startTime: startTime,
        speed: SPEEDS[speedIdx],
        displayMode: ASPECTS[aspectIdx],
        behaviorHints: s.behaviorHints
      }, {
        buffering: function (b) {
          if (b.active) {
            spinnerEl.classList.remove('hidden');
            spinLabel.textContent = b.percent > 0 ? ('Buffering ' + b.percent + '%') : 'Buffering…';
          } else {
            spinnerEl.classList.add('hidden');
          }
        },
        ready: function (info) {
          spinnerEl.classList.add('hidden');
          updateTimeUi(CS.player.getState().currentTime, info.duration);
          showOsd(false);
        },
        time: function (t) {
          updateTimeUi(t.currentTime, t.duration);
        },
        state: function (st) {
          toggleBtn.innerHTML = st.playing ? CS.env.ICONS.pause : CS.env.ICONS.play;
          showOsd(!st.playing);
        },
        ended: function () {
          saveProgress();
          CS.store.setWatched(ctx.videoId || ctx.id, true);
          if (ctx.nextEpisode && settings.autoPlayNext) playNextEpisode();
          else close();
        },
        error: function (msg) {
          if (settings.autoFallback && qIdx + 1 < queue.length) {
            CS.env.toast('Stream failed, trying next source…', 2200);
            startAt(qIdx + 1);
          } else {
            spinnerEl.classList.add('hidden');
            CS.env.toast('Playback error: ' + msg, 4000);
            showOsd(true);
          }
        }
      });
    }

    function cleanup() {
      if (closed) return;
      closed = true;
      saveProgress();
      if (osdTimer) clearTimeout(osdTimer);
      if (saveTimer) clearInterval(saveTimer);
      if (nextTimer) clearInterval(nextTimer);
      CS.player.stop();
      subLayer.classList.add('hidden');
      subText.textContent = '';
      overlay.innerHTML = '';
      overlay.classList.remove('active');
      CS.router.setOverlayHandler(null);
      CS.router.setZone('content');
    }

    function close() {
      cleanup();
      CS.app.reFocusCurrent();
    }

    overlay.querySelector('#p-rw').addEventListener('click', function () { CS.player.seekBy(-(settings.skipSec || 15)); showOsd(false); });
    toggleBtn.addEventListener('click', function () { CS.player.toggle(); showOsd(false); });
    overlay.querySelector('#p-ff').addEventListener('click', function () { CS.player.seekBy(settings.skipSec || 15); showOsd(false); });
    speedBtn.addEventListener('click', function () {
      speedIdx = (speedIdx + 1) % SPEEDS.length;
      CS.player.setSpeed(SPEEDS[speedIdx]);
      CS.store.updateSetting('playbackSpeed', SPEEDS[speedIdx]);
      speedBtn.textContent = SPEEDS[speedIdx] + 'x';
      showOsd(false);
    });
    aspectBtn.addEventListener('click', function () {
      aspectIdx = (aspectIdx + 1) % ASPECTS.length;
      var m = ASPECTS[aspectIdx];
      CS.player.setDisplayMode(m);
      CS.store.updateSetting('displayMode', m);
      aspectBtn.textContent = ASPECT_LABELS[m];
      CS.env.toast('Aspect: ' + ASPECT_LABELS[m], 1400);
      showOsd(false);
    });
    overlay.querySelector('#p-audio').addEventListener('click', function () { openDrawer('audio'); });
    overlay.querySelector('#p-subs').addEventListener('click', function () { openDrawer('subs'); });
    var nextBtn = overlay.querySelector('#p-next');
    if (nextBtn) nextBtn.addEventListener('click', playNextEpisode);
    overlay.querySelector('#p-sources').addEventListener('click', function () {
      cleanup();
      CS.views.streams.open(Object.assign({}, ctx, { autoPick: false }));
    });
    overlay.querySelector('#p-stop').addEventListener('click', close);

    CS.router.setZone('overlay');
    CS.router.setFocus(btns[bIdx], { noScroll: true });
    CS.router.setOverlayHandler(function (code) {
      var K = CS.env.KEYS;
      if (drawerMode) {
        if (code === K.RETURN || code === K.ESC || code === K.BACK_WEB || code === K.LEFT) { closeDrawer(); return; }
        if (code === K.DOWN && drawerItems.length) { dIdx = Math.min(drawerItems.length - 1, dIdx + 1); CS.router.setFocus(drawerItems[dIdx]); }
        else if (code === K.UP && drawerItems.length) { dIdx = Math.max(0, dIdx - 1); CS.router.setFocus(drawerItems[dIdx]); }
        else if (code === K.ENTER && drawerItems[dIdx]) drawerItems[dIdx].click();
        return;
      }

      if (code === K.PLAY_PAUSE) { CS.player.toggle(); showOsd(false); return; }
      if (code === K.PLAY) { CS.player.play(); showOsd(false); return; }
      if (code === K.PAUSE) { CS.player.pause(); showOsd(true); return; }
      if (code === K.STOP) { close(); return; }
      if (code === K.RW) { CS.player.seekBy(-(settings.skipSec || 15)); showOsd(false); return; }
      if (code === K.FF) { CS.player.seekBy(settings.skipSec || 15); showOsd(false); return; }
      if (code === K.CAPTION) { openDrawer('subs'); return; }

      if (code === K.RETURN || code === K.ESC || code === K.BACK_WEB) {
        if (nextShown && nextTimer) {
          clearInterval(nextTimer);
          nextTimer = null;
          nextCardEl.classList.add('hidden');
          return;
        }
        if (osdVisible && CS.player.getState().playing) {
          osdVisible = false;
          osdEl.classList.add('osd-hidden');
          return;
        }
        close();
        return;
      }

      if (!osdVisible) {
        if (code === K.LEFT) { CS.player.seekBy(-(settings.skipSec || 15)); showOsd(false); return; }
        if (code === K.RIGHT) { CS.player.seekBy(settings.skipSec || 15); showOsd(false); return; }
        showOsd(false);
        return;
      }

      if (code === K.RIGHT) { bIdx = Math.min(btns.length - 1, bIdx + 1); CS.router.setFocus(btns[bIdx], { noScroll: true }); showOsd(false); }
      else if (code === K.LEFT) { bIdx = Math.max(0, bIdx - 1); CS.router.setFocus(btns[bIdx], { noScroll: true }); showOsd(false); }
      else if (code === K.ENTER) {
        if (nextShown && nextTimer) { clearInterval(nextTimer); playNextEpisode(); return; }
        if (btns[bIdx]) btns[bIdx].click();
      } else {
        showOsd(false);
      }
    });

    /* Fetch addon subtitles in background */
    CS.stremio.fetchSubtitles(ctx.type || 'movie', ctx.videoId || ctx.id, CS.store.enabledAddons())
      .then(function (subs) {
        if (closed || !subs || !subs.length) return;
        externalSubs = externalSubs.concat(subs);
      }).catch(function () { /* ignore */ });

    saveTimer = setInterval(saveProgress, 10000);
    updateClockAndEnds();
    startAt(0);
  }

  CS.views = CS.views || {};
  CS.views.playerView = { open: open };
})(typeof window !== 'undefined' ? window : globalThis);
