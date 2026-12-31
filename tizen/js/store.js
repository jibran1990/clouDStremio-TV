/* clouDStremio Tizen — Persistent State Store (localStorage backed) */
(function (root) {
  'use strict';
  var CS = root.CS = root.CS || {};

  var KEY = 'cloudstremio_tizen_v1';

  var DEFAULT_ADDONS = [
    {
      transportUrl: 'https://v3-cinemeta.strem.io/manifest.json',
      transportName: 'http',
      manifest: {
        id: 'com.linvo.cinemeta',
        version: '3.0.13',
        name: 'Cinemeta',
        description: 'Official catalog for movies and series',
        resources: ['catalog', 'meta'],
        types: ['movie', 'series'],
        idPrefixes: ['tt'],
        catalogs: [
          { type: 'movie', id: 'top', name: 'Popular', extra: [{ name: 'genre' }, { name: 'search' }, { name: 'skip' }] },
          { type: 'series', id: 'top', name: 'Popular', extra: [{ name: 'genre' }, { name: 'search' }, { name: 'skip' }] },
          { type: 'movie', id: 'year', name: 'New Releases', extra: [{ name: 'genre' }, { name: 'skip' }] },
          { type: 'series', id: 'year', name: 'New Series', extra: [{ name: 'genre' }, { name: 'skip' }] },
          { type: 'movie', id: 'imdbRating', name: 'Featured', extra: [{ name: 'genre' }, { name: 'skip' }] },
          { type: 'series', id: 'imdbRating', name: 'Featured', extra: [{ name: 'genre' }, { name: 'skip' }] }
        ]
      }
    }
  ];

  var DEFAULT_SETTINGS = {
    theme: 'default',
    use24h: false,
    autoPlayBest: false,
    autoPlayNext: true,
    autoFallback: true,
    resumePlayback: true,
    spoilerBlur: true,
    skipSec: 15,
    subSize: 42,
    subColor: '#ffffff',
    subBgOpacity: 0.55,
    subLang: 'en',
    audioLang: 'en',
    displayMode: 'LETTER_BOX',
    playbackSpeed: 1
  };

  var state = {
    authKey: '',
    user: null,
    guestMode: false,
    addons: [],
    disabledAddons: {},
    customAddons: [],
    library: [],
    progress: {},
    watched: {},
    searchHistory: [],
    csBridgeUrl: '',
    csRepos: [],
    csPlugins: [],
    csSyncTs: 0,
    settings: clone(DEFAULT_SETTINGS)
  };

  function clone(obj) {
    try { return JSON.parse(JSON.stringify(obj)); } catch (e) { return {}; }
  }

  function load() {
    try {
      var raw = root.localStorage.getItem(KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          state.authKey = parsed.authKey || '';
          state.user = parsed.user || null;
          state.guestMode = !!parsed.guestMode;
          state.addons = Array.isArray(parsed.addons) ? parsed.addons : [];
          state.disabledAddons = parsed.disabledAddons && typeof parsed.disabledAddons === 'object' ? parsed.disabledAddons : {};
          state.customAddons = Array.isArray(parsed.customAddons) ? parsed.customAddons : [];
          state.library = Array.isArray(parsed.library) ? parsed.library : [];
          state.progress = parsed.progress && typeof parsed.progress === 'object' ? parsed.progress : {};
          state.watched = parsed.watched && typeof parsed.watched === 'object' ? parsed.watched : {};
          state.searchHistory = Array.isArray(parsed.searchHistory) ? parsed.searchHistory : [];
          state.csBridgeUrl = parsed.csBridgeUrl || '';
          state.csRepos = Array.isArray(parsed.csRepos) ? parsed.csRepos : [];
          state.csPlugins = Array.isArray(parsed.csPlugins) ? parsed.csPlugins : [];
          state.csSyncTs = parsed.csSyncTs || 0;
          state.settings = Object.assign(clone(DEFAULT_SETTINGS), parsed.settings || {});
        }
      }
    } catch (e) { /* ignore corrupt storage */ }
    if (!state.addons.length) state.addons = clone(DEFAULT_ADDONS);
    applyTheme();
  }

  function save() {
    try {
      root.localStorage.setItem(KEY, JSON.stringify(state));
    } catch (e) { /* quota exceeded */ }
  }

  function applyTheme() {
    if (typeof document === 'undefined' || !document.body) return;
    document.body.classList.remove('theme-emerald', 'theme-crimson', 'theme-amber', 'theme-violet');
    if (state.settings.theme && state.settings.theme !== 'default') {
      document.body.classList.add('theme-' + state.settings.theme);
    }
  }

  function addonKey(addon) {
    if (!addon) return '';
    return (addon.manifest && addon.manifest.id) || addon.transportUrl || '';
  }

  function allAddons() {
    var seen = {};
    var out = [];
    var lists = [state.addons || [], state.customAddons || []];
    for (var li = 0; li < lists.length; li++) {
      for (var i = 0; i < lists[li].length; i++) {
        var a = lists[li][i];
        var k = addonKey(a);
        if (!k || seen[k]) continue;
        seen[k] = true;
        out.push(a);
      }
    }
    if (!out.length) return clone(DEFAULT_ADDONS);
    /* Android TV/phone always keep Cinemeta as a built-in catalog source; Tizen must too,
       otherwise an account addon sync without Cinemeta leaves Home with zero catalogs */
    if (!out.some(function (a) { return a && a.manifest && a.manifest.id === 'com.linvo.cinemeta'; })) {
      out.push(clone(DEFAULT_ADDONS[0]));
    }
    return out;
  }

  function enabledAddons() {
    return allAddons().filter(function (a) {
      return !state.disabledAddons[addonKey(a)];
    });
  }

  function isAddonEnabled(addon) {
    return !state.disabledAddons[addonKey(addon)];
  }

  function toggleAddon(addon) {
    var k = addonKey(addon);
    if (!k) return;
    if (state.disabledAddons[k]) delete state.disabledAddons[k];
    else state.disabledAddons[k] = true;
    save();
  }

  function addCustomAddon(addon) {
    var k = addonKey(addon);
    state.customAddons = state.customAddons.filter(function (a) { return addonKey(a) !== k; });
    state.customAddons.push(addon);
    if (state.disabledAddons[k]) delete state.disabledAddons[k];
    save();
  }

  function removeCustomAddon(key) {
    state.customAddons = state.customAddons.filter(function (a) { return addonKey(a) !== key; });
    state.addons = state.addons.filter(function (a) { return addonKey(a) !== key; });
    delete state.disabledAddons[key];
    save();
  }

  function isCustomAddon(key) {
    return state.customAddons.some(function (a) { return addonKey(a) === key; });
  }

  function setAuth(authKey, user) {
    state.authKey = authKey || '';
    state.user = user || null;
    state.guestMode = false;
    save();
  }

  function clearAuth() {
    state.authKey = '';
    state.user = null;
    state.guestMode = false;
    state.addons = clone(DEFAULT_ADDONS);
    state.library = [];
    save();
  }

  function enterGuest() {
    state.guestMode = true;
    save();
  }

  function inLibrary(id) {
    return state.library.some(function (it) { return it && it._id === id && !it.removed; });
  }

  function upsertLibraryItem(item) {
    if (!item || !item._id) return;
    var found = false;
    for (var i = 0; i < state.library.length; i++) {
      if (state.library[i]._id === item._id) {
        state.library[i] = Object.assign({}, state.library[i], item);
        found = true;
        break;
      }
    }
    if (!found) state.library.unshift(item);
    save();
  }

  function getProgress(videoId) {
    return state.progress[videoId] || null;
  }

  function setProgress(videoId, timeSec, durationSec, meta) {
    if (!videoId || !durationSec || durationSec < 15) return;
    var pct = Math.min(1, Math.max(0, timeSec / durationSec));
    state.progress[videoId] = {
      time: timeSec,
      duration: durationSec,
      pct: pct,
      updatedAt: Date.now(),
      id: (meta && meta.id) || videoId.split(':')[0],
      type: (meta && meta.type) || 'movie',
      name: (meta && meta.name) || '',
      poster: (meta && meta.poster) || '',
      background: (meta && meta.background) || '',
      episodeTitle: (meta && meta.episodeTitle) || ''
    };
    if (pct >= 0.90) state.watched[videoId] = true;
    save();
  }

  function isWatched(videoId) {
    return !!state.watched[videoId];
  }

  function setWatched(videoId, val) {
    if (val) state.watched[videoId] = true;
    else delete state.watched[videoId];
    save();
  }

  function getContinueWatching() {
    var list = [];
    var seenSeries = {};
    var keys = Object.keys(state.progress);
    keys.sort(function (a, b) {
      return (state.progress[b].updatedAt || 0) - (state.progress[a].updatedAt || 0);
    });
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var p = state.progress[k];
      if (!p || p.pct < 0.02 || p.pct > 0.94) continue;
      if (seenSeries[p.id]) continue;
      seenSeries[p.id] = true;
      list.push({
        id: p.id,
        videoId: k,
        type: p.type || 'movie',
        name: p.name || p.id,
        poster: p.poster || ('https://images.metahub.space/poster/medium/' + p.id + '/img'),
        background: p.background || ('https://images.metahub.space/background/medium/' + p.id + '/img'),
        episodeTitle: p.episodeTitle || '',
        progress: p.pct,
        time: p.time,
        duration: p.duration,
        shape: 'landscape'
      });
      if (list.length >= 20) break;
    }
    return list;
  }

  function pushSearch(q) {
    q = String(q || '').trim();
    if (!q) return;
    state.searchHistory = [q].concat(state.searchHistory.filter(function (x) {
      return x.toLowerCase() !== q.toLowerCase();
    })).slice(0, 12);
    save();
  }

  function updateSetting(k, v) {
    state.settings[k] = v;
    if (k === 'theme') applyTheme();
    save();
  }

  function clearCache() {
    state.progress = {};
    state.searchHistory = [];
    save();
  }

  CS.store = {
    DEFAULT_ADDONS: DEFAULT_ADDONS,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    load: load,
    save: save,
    get: function () { return state; },
    applyTheme: applyTheme,
    addonKey: addonKey,
    allAddons: allAddons,
    enabledAddons: enabledAddons,
    isAddonEnabled: isAddonEnabled,
    toggleAddon: toggleAddon,
    addCustomAddon: addCustomAddon,
    removeCustomAddon: removeCustomAddon,
    isCustomAddon: isCustomAddon,
    setAuth: setAuth,
    clearAuth: clearAuth,
    enterGuest: enterGuest,
    inLibrary: inLibrary,
    upsertLibraryItem: upsertLibraryItem,
    getProgress: getProgress,
    setProgress: setProgress,
    isWatched: isWatched,
    setWatched: setWatched,
    getContinueWatching: getContinueWatching,
    pushSearch: pushSearch,
    updateSetting: updateSetting,
    clearCache: clearCache
  };
})(typeof window !== 'undefined' ? window : globalThis);
