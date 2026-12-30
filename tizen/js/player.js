/* clouDStremio Tizen — Dual-Engine Player (Samsung AVPlay + HTML5 fallback) */
(function (root) {
  'use strict';
  var CS = root.CS = root.CS || {};

  var mode = 'none'; /* 'avplay' | 'html5' | 'none' */
  var callbacks = {};
  var state = {
    playing: false,
    buffering: false,
    currentTime: 0,
    duration: 0,
    speed: 1,
    displayMode: 'LETTER_BOX',
    audioTracks: [],
    textTracks: [],
    selectedAudio: -1,
    selectedText: -1
  };
  var pendingSeek = 0;
  var htmlVideo = null;
  var suspended = false;
  var activeUrl = '';

  var DISPLAY_MAP = {
    LETTER_BOX: 'PLAYER_DISPLAY_MODE_LETTER_BOX',
    FULL_SCREEN: 'PLAYER_DISPLAY_MODE_FULL_SCREEN',
    ZOOM: 'PLAYER_DISPLAY_MODE_AUTO_ASPECT_RATIO'
  };

  function emit(name, arg) {
    if (callbacks && typeof callbacks[name] === 'function') {
      callbacks[name](arg);
    }
  }

  function av() {
    return (root.webapis && root.webapis.avplay) ? root.webapis.avplay : null;
  }

  function setBodyClass(m) {
    var html = document.documentElement;
    var body = document.body;
    html.classList.remove('playing-avplay', 'playing-html5');
    body.classList.remove('playing-avplay', 'playing-html5');
    if (m === 'avplay') {
      html.classList.add('playing-avplay');
      body.classList.add('playing-avplay');
    } else if (m === 'html5') {
      html.classList.add('playing-html5');
      body.classList.add('playing-html5');
    }
  }

  function applyDisplayMode(m) {
    state.displayMode = m || 'LETTER_BOX';
    if (mode === 'avplay' && av()) {
      try {
        av().setDisplayMethod(DISPLAY_MAP[state.displayMode] || DISPLAY_MAP.LETTER_BOX);
      } catch (e) { /* ignore */ }
    } else if (mode === 'html5' && htmlVideo) {
      htmlVideo.style.objectFit = state.displayMode === 'FULL_SCREEN' ? 'fill' : (state.displayMode === 'ZOOM' ? 'cover' : 'contain');
    }
  }

  function applyAvplayHeaders(behaviorHints) {
    var headers = behaviorHints && behaviorHints.proxyHeaders && behaviorHints.proxyHeaders.request;
    if (!headers || !av()) return;
    try {
      var keys = Object.keys(headers);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        var kl = k.toLowerCase();
        var v = String(headers[k] || '');
        if (kl === 'user-agent') av().setStreamingProperty('USER_AGENT', v);
        else if (kl === 'cookie') av().setStreamingProperty('COOKIE', v);
        else if (kl === 'referer' || kl === 'origin') {
          av().setStreamingProperty('CUSTOM_MESSAGE', k + ': ' + v);
        }
      }
    } catch (e) { /* ignore unsupported property */ }
  }

  function parseTracks() {
    state.audioTracks = [];
    state.textTracks = [];
    if (mode !== 'avplay' || !av()) return;
    try {
      var all = av().getTotalTrackInfo() || [];
      for (var i = 0; i < all.length; i++) {
        var t = all[i];
        var extra = {};
        try { extra = typeof t.extra_info === 'string' ? JSON.parse(t.extra_info) : (t.extra_info || {}); } catch (e) { extra = {}; }
        var lang = extra.language || extra.track_lang || ('Track ' + t.index);
        if (t.type === 'AUDIO') {
          var ch = extra.channels ? (' · ' + extra.channels + 'ch') : '';
          var codec = extra.fourCC ? (' · ' + extra.fourCC) : '';
          state.audioTracks.push({ index: t.index, lang: lang, label: String(lang).toUpperCase() + ch + codec });
        } else if (t.type === 'TEXT') {
          state.textTracks.push({ index: t.index, lang: lang, label: String(lang).toUpperCase() + ' (embedded)' });
        }
      }
      var cur = av().getCurrentStreamInfo() || [];
      for (var j = 0; j < cur.length; j++) {
        if (cur[j].type === 'AUDIO') state.selectedAudio = cur[j].index;
        if (cur[j].type === 'TEXT') state.selectedText = cur[j].index;
      }
    } catch (e) { /* ignore */ }
    emit('tracks', { audio: state.audioTracks, text: state.textTracks });
  }

  function openAvplay(url, opts) {
    var player = av();
    try {
      var st = player.getState();
      if (st && st !== 'NONE') {
        try { player.stop(); } catch (e1) { /* ignore */ }
        try { player.close(); } catch (e2) { /* ignore */ }
      }
    } catch (e0) { /* ignore */ }

    mode = 'avplay';
    setBodyClass('avplay');
    state.buffering = true;
    emit('buffering', { active: true, percent: 0 });

    try {
      player.open(url);
      player.setDisplayRect(0, 0, 1920, 1080);
      applyDisplayMode(opts.displayMode || CS.store.get().settings.displayMode);
      try { player.setTimeoutForBuffering(15); } catch (e) { /* ignore */ }
      try { player.setBufferingParam('PLAYER_BUFFER_FOR_PLAY', 'PLAYER_BUFFER_SIZE_IN_SECOND', 3); } catch (e) { /* ignore */ }
      try { player.setBufferingParam('PLAYER_BUFFER_FOR_RESUME', 'PLAYER_BUFFER_SIZE_IN_SECOND', 6); } catch (e) { /* ignore */ }
      applyAvplayHeaders(opts.behaviorHints);

      player.setListener({
        onbufferingstart: function () {
          state.buffering = true;
          emit('buffering', { active: true, percent: 0 });
        },
        onbufferingprogress: function (percent) {
          state.buffering = true;
          emit('buffering', { active: true, percent: percent || 0 });
        },
        onbufferingcomplete: function () {
          state.buffering = false;
          emit('buffering', { active: false, percent: 100 });
        },
        oncurrentplaytime: function (ms) {
          state.currentTime = (ms || 0) / 1000;
          emit('time', { currentTime: state.currentTime, duration: state.duration });
        },
        onstreamcompleted: function () {
          state.playing = false;
          emit('ended');
        },
        onevent: function () { /* ignore */ },
        onerror: function (errType) {
          state.playing = false;
          state.buffering = false;
          emit('error', String(errType || 'AVPlay playback error'));
        }
      });

      player.prepareAsync(function () {
        try {
          state.duration = (player.getDuration() || 0) / 1000;
          parseTracks();
          if (pendingSeek > 5 && state.duration > pendingSeek + 10) {
            try { player.seekTo(Math.floor(pendingSeek * 1000)); } catch (es) { /* ignore */ }
          }
          pendingSeek = 0;
          if (opts.speed && opts.speed !== 1) {
            try { player.setSpeed(opts.speed); state.speed = opts.speed; } catch (sp) { /* ignore */ }
          }
          player.play();
          state.playing = true;
          state.buffering = false;
          emit('ready', { duration: state.duration });
          emit('state', { playing: true });
        } catch (err) {
          emit('error', err && err.message ? err.message : 'Failed to start AVPlay');
        }
      }, function (err) {
        state.playing = false;
        state.buffering = false;
        emit('error', String(err || 'AVPlay prepare failed'));
      });
    } catch (err2) {
      state.playing = false;
      state.buffering = false;
      emit('error', err2 && err2.message ? err2.message : 'AVPlay open failed');
    }
  }

  function ensureHtmlVideo() {
    if (!htmlVideo) {
      htmlVideo = document.getElementById('html-player');
      htmlVideo.addEventListener('loadedmetadata', function () {
        state.duration = isFinite(htmlVideo.duration) ? htmlVideo.duration : 0;
        if (pendingSeek > 5 && state.duration > pendingSeek + 10) {
          try { htmlVideo.currentTime = pendingSeek; } catch (e) { /* ignore */ }
        }
        pendingSeek = 0;
        emit('ready', { duration: state.duration });
      });
      htmlVideo.addEventListener('timeupdate', function () {
        state.currentTime = htmlVideo.currentTime || 0;
        if (isFinite(htmlVideo.duration) && htmlVideo.duration > 0) state.duration = htmlVideo.duration;
        emit('time', { currentTime: state.currentTime, duration: state.duration });
      });
      htmlVideo.addEventListener('waiting', function () {
        state.buffering = true;
        emit('buffering', { active: true, percent: 0 });
      });
      htmlVideo.addEventListener('playing', function () {
        state.buffering = false;
        state.playing = true;
        emit('buffering', { active: false, percent: 100 });
        emit('state', { playing: true });
      });
      htmlVideo.addEventListener('pause', function () {
        state.playing = false;
        emit('state', { playing: false });
      });
      htmlVideo.addEventListener('ended', function () {
        state.playing = false;
        emit('ended');
      });
      htmlVideo.addEventListener('error', function () {
        state.playing = false;
        state.buffering = false;
        var code = htmlVideo.error ? htmlVideo.error.code : 0;
        emit('error', 'HTML5 video error (code ' + code + ')');
      });
    }
    return htmlVideo;
  }

  function openHtml5(url, opts) {
    mode = 'html5';
    setBodyClass('html5');
    var v = ensureHtmlVideo();
    state.buffering = true;
    emit('buffering', { active: true, percent: 0 });
    applyDisplayMode(opts.displayMode || CS.store.get().settings.displayMode);
    v.src = url;
    v.playbackRate = opts.speed || 1;
    state.speed = opts.speed || 1;
    state.audioTracks = [];
    state.textTracks = [];
    var p = v.play();
    if (p && typeof p.catch === 'function') {
      p.catch(function (err) {
        emit('error', err && err.message ? err.message : 'Unable to play stream');
      });
    }
  }

  function open(url, opts, cbs) {
    opts = opts || {};
    callbacks = cbs || {};
    activeUrl = url;
    pendingSeek = opts.startTime || 0;
    state.currentTime = pendingSeek;
    state.duration = 0;
    state.playing = false;
    state.selectedAudio = -1;
    state.selectedText = -1;
    if (av()) openAvplay(url, opts);
    else openHtml5(url, opts);
  }

  function play() {
    if (mode === 'avplay' && av()) {
      try { av().play(); state.playing = true; emit('state', { playing: true }); } catch (e) { /* ignore */ }
    } else if (mode === 'html5' && htmlVideo) {
      htmlVideo.play();
    }
  }

  function pause() {
    if (mode === 'avplay' && av()) {
      try { av().pause(); state.playing = false; emit('state', { playing: false }); } catch (e) { /* ignore */ }
    } else if (mode === 'html5' && htmlVideo) {
      htmlVideo.pause();
    }
  }

  function toggle() {
    if (state.playing) pause();
    else play();
  }

  function seek(sec) {
    var target = Math.max(0, state.duration > 0 ? Math.min(state.duration - 1, sec) : sec);
    state.currentTime = target;
    if (mode === 'avplay' && av()) {
      try { av().seekTo(Math.floor(target * 1000)); } catch (e) { /* ignore */ }
    } else if (mode === 'html5' && htmlVideo) {
      try { htmlVideo.currentTime = target; } catch (e) { /* ignore */ }
    }
    emit('time', { currentTime: state.currentTime, duration: state.duration });
  }

  function seekBy(deltaSec) {
    seek(state.currentTime + deltaSec);
  }

  function setSpeed(speed) {
    state.speed = speed;
    if (mode === 'avplay' && av()) {
      try { av().setSpeed(speed); } catch (e) { /* ignore */ }
    } else if (mode === 'html5' && htmlVideo) {
      htmlVideo.playbackRate = speed;
    }
  }

  function selectAudio(index) {
    state.selectedAudio = index;
    if (mode === 'avplay' && av()) {
      try { av().setSelectTrack('AUDIO', index); } catch (e) { /* ignore */ }
    }
  }

  function selectText(index) {
    state.selectedText = index;
    if (mode === 'avplay' && av()) {
      try {
        if (index < 0) av().setSilentSubtitle(true);
        else {
          av().setSilentSubtitle(false);
          av().setSelectTrack('TEXT', index);
        }
      } catch (e) { /* ignore */ }
    }
  }

  function stop() {
    if (mode === 'avplay' && av()) {
      try { av().stop(); } catch (e1) { /* ignore */ }
      try { av().close(); } catch (e2) { /* ignore */ }
    } else if (mode === 'html5' && htmlVideo) {
      try { htmlVideo.pause(); htmlVideo.removeAttribute('src'); htmlVideo.load(); } catch (e3) { /* ignore */ }
    }
    mode = 'none';
    activeUrl = '';
    state.playing = false;
    state.buffering = false;
    setBodyClass('none');
  }

  function onVisibilityChange() {
    if (mode !== 'avplay' || !av()) return;
    if (document.hidden) {
      suspended = true;
      try { av().suspend(); } catch (e) { /* ignore */ }
    } else if (suspended) {
      suspended = false;
      try { av().restore(activeUrl, Math.floor(state.currentTime * 1000), false); } catch (e) { /* ignore */ }
    }
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  CS.player = {
    open: open,
    play: play,
    pause: pause,
    toggle: toggle,
    seek: seek,
    seekBy: seekBy,
    setSpeed: setSpeed,
    setDisplayMode: applyDisplayMode,
    selectAudio: selectAudio,
    selectText: selectText,
    stop: stop,
    getState: function () { return state; },
    getMode: function () { return mode; }
  };
})(typeof window !== 'undefined' ? window : globalThis);
