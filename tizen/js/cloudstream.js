/* clouDStremio Tizen — CloudStream (.cs3) Sync, Repo Browser & Runner Bridge Client */
(function (root) {
  'use strict';
  var CS = root.CS = root.CS || {};

  var SYNC_DOC_ID = 'cloudstremio:sync';
  var bridgeStatus = { connected: false, url: '', info: null, error: '' };

  function normBridgeUrl(raw) {
    var u = String(raw || '').trim();
    if (!u) return '';
    if (!/^https?:\/\//i.test(u)) u = 'http://' + u;
    return u.replace(/\/manifest\.json(?:\?.*)?$/i, '').replace(/\/+$/, '');
  }

  function normRepoUrl(raw) {
    var u = String(raw || '').trim();
    if (!u) return '';
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    return u;
  }

  function base64ToBytes(b64) {
    var clean = String(b64 || '').replace(/\s+/g, '');
    var bin = root.atob(clean);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function gunzipBase64(b64) {
    var bytes = base64ToBytes(b64);
    if (typeof root.DecompressionStream === 'function' && typeof root.Response === 'function') {
      var ds = new root.DecompressionStream('gzip');
      var stream = new root.Blob([bytes]).stream().pipeThrough(ds);
      return new root.Response(stream).text();
    }
    return Promise.reject(new Error('Gzip decompression unavailable on this runtime'));
  }

  /* Pull cloudstremio:sync snapshot from Stremio account (same format as Android CsCloudSync.kt) */
  function pullSyncSnapshot() {
    var authKey = CS.store.get().authKey;
    if (!authKey) return Promise.reject(new Error('Sign in to Stremio first'));
    return CS.stremio.httpJson(CS.stremio.STREMIO_API + '/api/datastoreGet', {
      method: 'POST',
      timeout: 12000,
      body: {
        type: 'DatastoreGet',
        authKey: authKey,
        collection: 'libraryItem',
        ids: [SYNC_DOC_ID],
        all: false
      }
    }).then(function (res) {
      var arr = (res && Array.isArray(res.result)) ? res.result : [];
      if (!arr.length || !arr[0] || !arr[0].name) return null;
      return gunzipBase64(arr[0].name).then(function (txt) {
        var snap = JSON.parse(txt);
        var st = CS.store.get();
        if (Array.isArray(snap.repos)) st.csRepos = snap.repos;
        if (Array.isArray(snap.installed)) st.csPlugins = snap.installed;
        st.csSyncTs = snap.ts || Date.now();
        CS.store.save();
        return snap;
      });
    });
  }

  /* Direct CloudStream repo JSON parser (repo.json -> pluginLists -> plugins[]) */
  function fetchRepoPlugins(repoUrl) {
    var url = normRepoUrl(repoUrl);
    if (!url) return Promise.reject(new Error('Invalid repository URL'));
    return CS.stremio.httpJson(url, { timeout: 12000 }).then(function (repo) {
      if (!repo) throw new Error('Empty repository response');
      /* Handle direct plugin list array */
      if (Array.isArray(repo)) {
        return {
          repo: { url: url, name: url.split('/').slice(-2, -1)[0] || 'Repo', description: '' },
          plugins: normalizePluginList(repo, url, 'Repo')
        };
      }
      var repoInfo = {
        url: url,
        name: repo.name || 'CloudStream Repo',
        description: repo.description || '',
        iconUrl: repo.iconUrl || ''
      };
      var lists = Array.isArray(repo.pluginLists) ? repo.pluginLists : [];
      if (!lists.length) {
        return { repo: repoInfo, plugins: [] };
      }
      return Promise.all(lists.map(function (listUrl) {
        return CS.stremio.httpJson(listUrl, { timeout: 12000 }).then(function (arr) {
          return Array.isArray(arr) ? normalizePluginList(arr, url, repoInfo.name) : [];
        }).catch(function () { return []; });
      })).then(function (groups) {
        var flat = [];
        for (var i = 0; i < groups.length; i++) {
          for (var j = 0; j < groups[i].length; j++) flat.push(groups[i][j]);
        }
        return { repo: repoInfo, plugins: flat };
      });
    });
  }

  function normalizePluginList(arr, repoUrl, repoName) {
    return arr.filter(function (p) { return p && (p.internalName || p.name) && p.url; }).map(function (p) {
      return {
        repoUrl: repoUrl,
        repoName: repoName,
        internalName: p.internalName || p.name,
        name: p.name || p.internalName,
        url: p.url,
        version: p.version || 1,
        apiVersion: p.apiVersion || 1,
        status: p.status != null ? p.status : 1,
        authors: Array.isArray(p.authors) ? p.authors : [],
        description: p.description || '',
        tvTypes: Array.isArray(p.tvTypes) ? p.tvTypes : [],
        language: p.language || '',
        iconUrl: p.iconUrl || '',
        fileSize: p.fileSize || 0,
        fileHash: p.fileHash || ''
      };
    });
  }

  /* ===== CloudStream Runner Bridge (Android clouDStremio LAN or self-hosted) ===== */
  function registerBridgeAddon(baseUrl) {
    var manifestUrl = baseUrl + '/manifest.json';
    return CS.stremio.fetchManifest(manifestUrl).then(function (addon) {
      var st = CS.store.get();
      /* Replace any previous cloudstream bridge addon */
      st.customAddons = (st.customAddons || []).filter(function (a) {
        return !(a && a.manifest && (a.manifest.id === addon.manifest.id || a.transportUrl === manifestUrl));
      });
      st.customAddons.push(addon);
      delete st.disabledAddons[CS.store.addonKey(addon)];
      CS.store.save();
      if (CS.views && CS.views.home && CS.views.home.invalidate) CS.views.home.invalidate();
      return addon;
    });
  }

  function connectBridge(rawUrl) {
    var base = normBridgeUrl(rawUrl);
    if (!base) return Promise.reject(new Error('Enter a valid Runner URL (e.g. http://192.168.1.50:11470)'));
    return CS.stremio.httpJson(base + '/cs/status', { timeout: 6000 }).then(function (info) {
      if (!info || !info.ok) throw new Error('Runner did not respond cleanly');
      bridgeStatus = { connected: true, url: base, info: info, error: '' };
      CS.store.get().csBridgeUrl = base;
      CS.store.save();
      return registerBridgeAddon(base).then(function () {
        return refreshFromBridge().then(function () { return info; });
      }).catch(function () {
        return info;
      });
    }).catch(function (err) {
      bridgeStatus = { connected: false, url: base, info: null, error: err.message || 'Unreachable' };
      throw err;
    });
  }

  function disconnectBridge() {
    var oldUrl = bridgeStatus.url || CS.store.get().csBridgeUrl;
    bridgeStatus = { connected: false, url: '', info: null, error: '' };
    var st = CS.store.get();
    if (oldUrl) {
      var mf = oldUrl + '/manifest.json';
      st.customAddons = (st.customAddons || []).filter(function (a) { return a.transportUrl !== mf; });
    }
    st.csBridgeUrl = '';
    CS.store.save();
    if (CS.views && CS.views.home && CS.views.home.invalidate) CS.views.home.invalidate();
  }

  function checkBridgeSilently() {
    var url = CS.store.get().csBridgeUrl;
    if (!url) return Promise.resolve(false);
    return CS.stremio.httpJson(url + '/cs/status', { timeout: 3500 }).then(function (info) {
      if (info && info.ok) {
        bridgeStatus = { connected: true, url: url, info: info, error: '' };
        registerBridgeAddon(url).catch(function () { /* ignore */ });
        return true;
      }
      bridgeStatus = { connected: false, url: url, info: null, error: 'Offline' };
      return false;
    }).catch(function () {
      bridgeStatus = { connected: false, url: url, info: null, error: 'Offline' };
      return false;
    });
  }

  function refreshFromBridge() {
    if (!bridgeStatus.connected || !bridgeStatus.url) return Promise.resolve(null);
    var base = bridgeStatus.url;
    return Promise.all([
      CS.stremio.httpJson(base + '/cs/status', { timeout: 5000 }).catch(function () { return null; }),
      CS.stremio.httpJson(base + '/cs/repos', { timeout: 6000 }).catch(function () { return null; }),
      CS.stremio.httpJson(base + '/cs/plugins', { timeout: 6000 }).catch(function () { return null; })
    ]).then(function (res) {
      var st = CS.store.get();
      if (res[0] && res[0].ok) bridgeStatus.info = res[0];
      if (res[1] && Array.isArray(res[1].repos)) st.csRepos = res[1].repos;
      if (res[2] && Array.isArray(res[2].plugins)) st.csPlugins = res[2].plugins;
      CS.store.save();
      return { status: res[0], repos: st.csRepos, plugins: st.csPlugins };
    });
  }

  function bridgePost(path, payload, timeoutMs) {
    if (!bridgeStatus.connected || !bridgeStatus.url) {
      return Promise.reject(new Error('Connect a CloudStream Runner Bridge first'));
    }
    return CS.stremio.httpJson(bridgeStatus.url + path, {
      method: 'POST',
      timeout: timeoutMs || 25000,
      body: payload
    }).then(function (res) {
      if (res && res.ok === false) throw new Error(res.error || 'Runner request failed');
      /* Refresh manifest addon & local snapshot */
      registerBridgeAddon(bridgeStatus.url).catch(function () { /* ignore */ });
      return res;
    });
  }

  function addRepo(rawUrl) {
    var url = normRepoUrl(rawUrl);
    if (!url) return Promise.reject(new Error('Enter a valid repository URL'));
    if (bridgeStatus.connected) {
      return bridgePost('/cs/repos/add', { url: url }, 20000).then(function (res) {
        return refreshFromBridge().then(function () { return res.repo; });
      });
    }
    /* Offline/local mode: parse directly on TV & save to list */
    return fetchRepoPlugins(url).then(function (data) {
      var st = CS.store.get();
      st.csRepos = (st.csRepos || []).filter(function (r) { return r.url !== url; });
      st.csRepos.push(Object.assign({}, data.repo, { pluginCount: data.plugins.length }));
      CS.store.save();
      return data.repo;
    });
  }

  function removeRepo(url) {
    if (bridgeStatus.connected) {
      return bridgePost('/cs/repos/remove', { url: url }, 10000).then(function () {
        return refreshFromBridge();
      });
    }
    var st = CS.store.get();
    st.csRepos = (st.csRepos || []).filter(function (r) { return r.url !== url; });
    CS.store.save();
    return Promise.resolve();
  }

  function installPlugin(plugin) {
    return bridgePost('/cs/plugins/install', { plugin: plugin }, 45000).then(function (res) {
      return refreshFromBridge().then(function () { return res; });
    });
  }

  function togglePlugin(internalName, enabled) {
    return bridgePost('/cs/plugins/toggle', { internalName: internalName, enabled: !!enabled }, 12000).then(function () {
      return refreshFromBridge();
    });
  }

  function removePlugin(internalName) {
    return bridgePost('/cs/plugins/remove', { internalName: internalName }, 12000).then(function () {
      return refreshFromBridge();
    });
  }

  CS.cloudstream = {
    SYNC_DOC_ID: SYNC_DOC_ID,
    normBridgeUrl: normBridgeUrl,
    normRepoUrl: normRepoUrl,
    normalizePluginList: normalizePluginList,
    pullSyncSnapshot: pullSyncSnapshot,
    fetchRepoPlugins: fetchRepoPlugins,
    connectBridge: connectBridge,
    disconnectBridge: disconnectBridge,
    checkBridgeSilently: checkBridgeSilently,
    refreshFromBridge: refreshFromBridge,
    addRepo: addRepo,
    removeRepo: removeRepo,
    installPlugin: installPlugin,
    togglePlugin: togglePlugin,
    removePlugin: removePlugin,
    getStatus: function () { return bridgeStatus; }
  };
})(typeof window !== 'undefined' ? window : globalThis);
