/* clouDStremio Tizen — Stremio Protocol Client, Addon Aggregator & Subtitle Parser */
(function (root) {
  'use strict';
  var CS = root.CS = root.CS || {};

  var STREMIO_API = 'https://api.strem.io';
  var CINEMETA = 'https://v3-cinemeta.strem.io';
  var LINK_API = 'https://link.stremio.com';
  var CLOUDSTREAM_TIMEOUT_MS = 6500; /* strict 6 s per CloudStream scraper + small HTTP margin */
  var HEAD_TIMEOUT_MS = 2500;

  function baseUrlOf(manifestUrl) {
    return String(manifestUrl || '').replace(/\/manifest\.json(?:\?.*)?$/i, '').replace(/\/+$/, '');
  }

  function normalizeAddonUrl(input) {
    var u = String(input || '').trim();
    if (!u) return '';
    u = u.replace(/^stremio:\/\//i, 'https://');
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    if (!/\/manifest\.json(?:\?.*)?$/i.test(u)) {
      u = u.replace(/\/+$/, '') + '/manifest.json';
    }
    return u;
  }

  function httpJson(url, opts) {
    opts = opts || {};
    var timeoutMs = opts.timeout || 12000;
    return new Promise(function (resolve, reject) {
      var done = false;
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        if (ctrl) { try { ctrl.abort(); } catch (e) { /* ignore */ } }
        reject(new Error('Request timed out'));
      }, timeoutMs);

      var fetchOpts = {
        method: opts.method || 'GET',
        headers: opts.headers || {}
      };
      if (opts.body !== undefined) {
        fetchOpts.body = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
        if (!fetchOpts.headers['Content-Type']) {
          fetchOpts.headers['Content-Type'] = 'application/json';
        }
      }
      if (ctrl) fetchOpts.signal = ctrl.signal;

      fetch(url, fetchOpts).then(function (res) {
        return res.text().then(function (txt) {
          if (done) return;
          done = true;
          clearTimeout(timer);
          var json = null;
          try { json = txt ? JSON.parse(txt) : null; } catch (e) { json = null; }
          if (!res.ok) {
            var errMsg = (json && json.error && (json.error.message || json.error)) || ('HTTP ' + res.status);
            var err = new Error(errMsg);
            err.status = res.status;
            err.data = json;
            reject(err);
            return;
          }
          resolve(json);
        });
      }).catch(function (err) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        reject(err || new Error('Network error'));
      });
    });
  }

  function httpText(url, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        if (ctrl) { try { ctrl.abort(); } catch (e) { /* ignore */ } }
        reject(new Error('Timeout'));
      }, timeoutMs || 10000);
      fetch(url, ctrl ? { signal: ctrl.signal } : {}).then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.text();
      }).then(function (txt) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(txt);
      }).catch(function (e) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        reject(e);
      });
    });
  }

  /* lightweight bounded HEAD for direct HTTP links with no size in the title or URL */
  function headContentLength(url, headers, timeoutMs) {
    if (!/^https?:\/\//i.test(String(url || ''))) return Promise.resolve(0);
    return new Promise(function (resolve) {
      var done = false;
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        if (ctrl) { try { ctrl.abort(); } catch (e) { /* ignore */ } }
        resolve(0);
      }, timeoutMs || HEAD_TIMEOUT_MS);
      var opts = { method: 'HEAD', headers: headers || {} };
      if (ctrl) opts.signal = ctrl.signal;
      fetch(url, opts).then(function (res) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        var len = res && res.ok ? parseInt(res.headers && res.headers.get('Content-Length'), 10) : 0;
        resolve(isFinite(len) && len > 0 ? len : 0);
      }).catch(function () {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(0);
      });
    });
  }

  /* ===== Account & Sync ===== */
  function login(email, password) {
    return httpJson(STREMIO_API + '/api/login', {
      method: 'POST',
      body: { type: 'Login', email: email, password: password, facebook: false }
    }).then(function (res) {
      if (res && res.error) throw new Error(res.error.message || 'Sign-in failed');
      var r = res && res.result;
      if (!r || !r.authKey) throw new Error('No authKey returned');
      return { authKey: r.authKey, user: r.user || { email: email } };
    });
  }

  function getUser(authKey) {
    return httpJson(STREMIO_API + '/api/getUser', {
      method: 'POST',
      body: { type: 'GetUser', authKey: authKey }
    }).then(function (res) {
      if (res && res.error) throw new Error(res.error.message || 'Session expired');
      return res && res.result ? res.result : null;
    });
  }

  function createLinkCode() {
    return httpJson(LINK_API + '/api/create', { timeout: 10000 }).then(function (res) {
      var r = (res && res.result) || res;
      if (!r || !r.code) throw new Error('Could not create link code');
      return {
        code: r.code,
        link: r.link || (LINK_API + '/' + r.code)
      };
    });
  }

  function pollLinkCode(code) {
    return httpJson(LINK_API + '/api/read?code=' + encodeURIComponent(code), { timeout: 8000 })
      .then(function (res) {
        var r = (res && res.result) || res;
        if (r && r.authKey) return { ready: true, authKey: r.authKey };
        /* code 101 is returned for fresh waiting codes too — do NOT treat as expired */
        return { ready: false, expired: false };
      }).catch(function (err) {
        if (err && (err.status === 404 || err.status === 410)) {
          return { ready: false, expired: true };
        }
        return { ready: false, expired: false };
      });
  }

  function syncAddons(authKey) {
    return httpJson(STREMIO_API + '/api/addonCollectionGet', {
      method: 'POST',
      body: { type: 'AddonCollectionGet', authKey: authKey, update: true }
    }).then(function (res) {
      if (res && res.error) throw new Error(res.error.message || 'Addon sync failed');
      var addons = (res && res.result && Array.isArray(res.result.addons)) ? res.result.addons : [];
      return addons;
    });
  }

  function pullLibrary(authKey) {
    return httpJson(STREMIO_API + '/api/datastoreGet', {
      method: 'POST',
      body: { type: 'DatastoreGet', authKey: authKey, collection: 'libraryItem', ids: [], all: true }
    }).then(function (res) {
      if (res && res.error) throw new Error(res.error.message || 'Library sync failed');
      var items = (res && Array.isArray(res.result)) ? res.result : [];
      return items.filter(function (it) {
        return it && it._id && (it.type === 'movie' || it.type === 'series' || it.type === 'channel' || it.type === 'tv') && !it.removed;
      });
    });
  }

  function pushLibraryItem(authKey, item) {
    if (!authKey || !item || !item._id) return Promise.resolve(false);
    return httpJson(STREMIO_API + '/api/datastorePut', {
      method: 'POST',
      body: { authKey: authKey, collection: 'libraryItem', changes: [item] }
    }).then(function () { return true; }).catch(function () { return false; });
  }

  function fetchManifest(rawUrl) {
    var url = normalizeAddonUrl(rawUrl);
    if (!url) return Promise.reject(new Error('Invalid URL'));
    return httpJson(url, { timeout: 10000 }).then(function (manifest) {
      if (!manifest || !manifest.id || !manifest.name) {
        throw new Error('Not a valid Stremio addon manifest');
      }
      return {
        transportUrl: url,
        transportName: 'http',
        manifest: manifest
      };
    });
  }

  /* ===== Meta & Poster helpers ===== */
  function isImdb(id) {
    return typeof id === 'string' && /^tt\d+/.test(id);
  }

  function normalizeItem(raw, defaultType) {
    if (!raw || !raw.id) return null;
    var id = raw.id;
    var type = raw.type || defaultType || 'movie';
    var poster = raw.poster || (isImdb(id) ? 'https://images.metahub.space/poster/medium/' + id + '/img' : '');
    var background = raw.background || (isImdb(id) ? 'https://images.metahub.space/background/medium/' + id + '/img' : poster);
    var logo = raw.logo || (isImdb(id) ? 'https://images.metahub.space/logo/medium/' + id + '/img' : '');
    return {
      id: id,
      type: type,
      name: raw.name || raw.title || id,
      poster: poster,
      background: background,
      logo: logo,
      description: raw.description || '',
      imdbRating: raw.imdbRating || '',
      year: raw.year || (raw.releaseInfo ? String(raw.releaseInfo).slice(0, 4) : ''),
      releaseInfo: raw.releaseInfo || '',
      runtime: raw.runtime || '',
      genres: Array.isArray(raw.genres) ? raw.genres : (Array.isArray(raw.genre) ? raw.genre : []),
      shape: raw.posterShape === 'landscape' ? 'landscape' : (raw.posterShape === 'square' ? 'square' : 'poster')
    };
  }

  function addonSupportsResource(addon, resource, type, id) {
    var m = addon && addon.manifest;
    if (!m) return false;
    var resources = m.resources || [];
    var matched = null;
    for (var i = 0; i < resources.length; i++) {
      var r = resources[i];
      if (typeof r === 'string' && r === resource) { matched = { name: r }; break; }
      if (r && typeof r === 'object' && r.name === resource) { matched = r; break; }
    }
    if (!matched) return false;
    var types = matched.types || m.types || [];
    if (type && types.length && types.indexOf(type) === -1) return false;
    var prefixes = matched.idPrefixes || m.idPrefixes || null;
    if (id && Array.isArray(prefixes) && prefixes.length) {
      var ok = prefixes.some(function (p) { return id.indexOf(p) === 0; });
      if (!ok) return false;
    }
    return true;
  }

  /* ===== Catalogs ===== */
  function buildCatalogDefs(addons) {
    var defs = [];
    var seen = {};
    for (var i = 0; i < addons.length; i++) {
      var a = addons[i];
      var m = a && a.manifest;
      if (!m || !Array.isArray(m.catalogs)) continue;
      var base = baseUrlOf(a.transportUrl);
      if (!base) continue;
      for (var j = 0; j < m.catalogs.length; j++) {
        var c = m.catalogs[j];
        if (!c || !c.type || !c.id) continue;
        /* Skip search-only catalogs */
        var extra = Array.isArray(c.extra) ? c.extra : [];
        var hasRequiredNonOpt = extra.some(function (e) { return e && e.isRequired && e.name === 'search'; });
        if (hasRequiredNonOpt) continue;
        var hasSkip = extra.some(function (e) { return e && e.name === 'skip'; });
        var hasSearch = extra.some(function (e) { return e && e.name === 'search'; });
        var genreExtra = extra.filter(function (e) { return e && e.name === 'genre' && Array.isArray(e.options); })[0] || null;
        var key = m.id + ':' + c.type + ':' + c.id;
        if (seen[key]) continue;
        seen[key] = true;
        var typeLabel = c.type === 'movie' ? 'Movies' : (c.type === 'series' ? 'Series' : c.type.toUpperCase());
        var title = (c.name || c.id) + ' ' + typeLabel;
        if (m.id !== 'com.linvo.cinemeta' && c.name && c.name.toLowerCase().indexOf(m.name.toLowerCase()) === -1) {
          title = (c.name || c.id) + ' · ' + m.name;
        }
        defs.push({
          key: key,
          addonId: m.id,
          addonName: m.name,
          base: base,
          type: c.type,
          id: c.id,
          title: title,
          hasSkip: hasSkip,
          hasSearch: hasSearch,
          genres: genreExtra ? genreExtra.options : []
        });
      }
    }
    return defs;
  }

  function fetchCatalog(def, opts) {
    opts = opts || {};
    var parts = [];
    if (opts.genre && opts.genre !== 'All') parts.push('genre=' + encodeURIComponent(opts.genre));
    if (opts.search) parts.push('search=' + encodeURIComponent(opts.search));
    if (opts.skip) parts.push('skip=' + encodeURIComponent(opts.skip));
    var extraPath = parts.length ? '/' + parts.join('&') : '';
    var url = def.base + '/catalog/' + encodeURIComponent(def.type) + '/' + encodeURIComponent(def.id) + extraPath + '.json';
    return httpJson(url, { timeout: 11000 }).then(function (res) {
      var metas = (res && Array.isArray(res.metas)) ? res.metas : [];
      return metas.map(function (m) { return normalizeItem(m, def.type); }).filter(Boolean);
    });
  }

  function fetchSearchAll(query, addons) {
    var defs = buildCatalogDefs(addons).filter(function (d) { return d.hasSearch; });
    if (!defs.length) {
      defs = [
        { base: CINEMETA, type: 'movie', id: 'top', hasSearch: true, title: 'Movies' },
        { base: CINEMETA, type: 'series', id: 'top', hasSearch: true, title: 'Series' }
      ];
    }
    return Promise.all(defs.slice(0, 6).map(function (d) {
      return fetchCatalog(d, { search: query }).catch(function () { return []; });
    })).then(function (groups) {
      var seen = {};
      var out = [];
      for (var i = 0; i < groups.length; i++) {
        for (var j = 0; j < groups[i].length; j++) {
          var it = groups[i][j];
          var k = it.type + ':' + it.id;
          if (seen[k]) continue;
          seen[k] = true;
          out.push(it);
        }
      }
      return out;
    });
  }

  /* ===== Meta ===== */
  function fetchMeta(type, id, addons) {
    var candidates = [];
    for (var i = 0; i < addons.length; i++) {
      if (addonSupportsResource(addons[i], 'meta', type, id)) {
        candidates.push(baseUrlOf(addons[i].transportUrl));
      }
    }
    if (candidates.indexOf(CINEMETA) === -1 && isImdb(id)) candidates.push(CINEMETA);
    if (!candidates.length) candidates.push(CINEMETA);

    function tryAt(idx) {
      if (idx >= candidates.length) return Promise.reject(new Error('Metadata not found'));
      var url = candidates[idx] + '/meta/' + encodeURIComponent(type) + '/' + encodeURIComponent(id) + '.json';
      return httpJson(url, { timeout: 10000 }).then(function (res) {
        if (res && res.meta && res.meta.id) return res.meta;
        return tryAt(idx + 1);
      }).catch(function () {
        return tryAt(idx + 1);
      });
    }
    return tryAt(0);
  }

  /* ===== Stream parsing & smart ranking ===== */
  function formatSize(bytes) {
    if (bytes >= 1024 * 1024 * 1024) return (bytes / (1024 * 1024 * 1024)).toFixed(1) + ' GB';
    return Math.round(bytes / (1024 * 1024)) + ' MB';
  }

  function parseStreamMeta(s) {
    var bh = s.behaviorHints || {};
    var url = s.url || '';
    var decodedUrl = url;
    try { decodedUrl = decodeURIComponent(url.replace(/\+/g, ' ')); } catch (e) { /* keep raw */ }
    var text = ((s.name || '') + ' ' + (s.title || '') + ' ' + (s.description || '') +
      ' ' + (bh.filename || '') + ' ' + decodedUrl).replace(/\n/g, ' ');
    var upper = text.toUpperCase();
    var quality = '';
    var qScore = 0;
    if (/\b(2160P|4K|UHD)\b/.test(upper)) { quality = '4K'; qScore = 400; }
    else if (/\b1440P\b/.test(upper)) { quality = '1440p'; qScore = 350; }
    else if (/\b1080P\b/.test(upper)) { quality = '1080p'; qScore = 300; }
    else if (/\b720P\b/.test(upper)) { quality = '720p'; qScore = 200; }
    else if (/\b(480P|SD|HDRIP|DVDRIP)\b/.test(upper)) { quality = 'SD'; qScore = 100; }

    var tags = [], badges = [];
    function tag(t) { if (t && tags.indexOf(t) < 0) tags.push(t); }
    function badge(label, kind) {
      if (!label) return;
      for (var i = 0; i < badges.length; i++) if (badges[i].label === label && badges[i].kind === kind) return;
      badges.push({ label: label, kind: kind });
    }
    var score = qScore;
    var hasDv = /\b(DOLBY\s*VISION|DOVI|DV)\b/.test(upper);
    if (hasDv) { tag('DV'); score += 50; }
    if (/\bHDR10\+/.test(upper)) { tag('HDR10+'); score += 45; }
    else if (/\bHDR10\b/.test(upper)) { tag('HDR10'); score += 40; }
    else if (/\bHDR\b/.test(upper)) { tag('HDR'); score += 35; }
    if (/\b(REMUX)\b/.test(upper)) { tag('REMUX'); score += 30; }
    if (/\b(ATMOS)\b/.test(upper)) { tag('ATMOS'); score += 20; }
    if (/\b(TRUEHD)\b/.test(upper)) { tag('TrueHD'); score += 16; }
    else if (/\b(DTS[- ]?HD|DTS)\b/.test(upper)) { tag('DTS'); score += 12; }
    else if (/\b(EAC3|DDP|DD\+|AC3)\b/.test(upper)) { tag('DD+'); score += 10; }
    if (/\b(HEVC|X265|H\.?265)\b/.test(upper)) { tag('HEVC'); score += 8; }
    else if (/\bAV1\b/.test(upper)) { tag('AV1'); score += 6; }

    /* structured color-coded pills (uniform for Stremio and CloudStream rows) */
    if (quality) badge(quality, 1);
    var hdr = hasDv ? 'DV' : '';
    var h10 = /\bHDR10\+/.test(upper) ? 'HDR10+' : (/\bHDR10\b/.test(upper) ? 'HDR10' : (/\bHDR\b/.test(upper) ? 'HDR' : ''));
    if (hdr && h10) badge(hdr + ' · ' + h10, 2);
    else if (hdr || h10) badge(hdr || h10, 2);
    if (/\b(HEVC|X265|H\.?265)\b/.test(upper)) badge('HEVC', 3);
    else if (/\bAV1\b/.test(upper)) badge('AV1', 3);
    else if (/\b(X264|H\.?264|AVC)\b/.test(upper)) badge('H264', 3);
    var aud = [];
    if (/\b(ATMOS)\b/.test(upper)) aud.push('Atmos');
    if (/\b(TRUEHD)\b/.test(upper)) aud.push('TrueHD');
    else if (/\bDTS[- ]?HD\b/.test(upper)) aud.push('DTS-HD');
    else if (/\bDTS\b/.test(upper)) aud.push('DTS');
    else if (/\b(EAC3|DDP|DD\+)\b/.test(upper)) aud.push('DD+');
    else if (/\bAC3\b/.test(upper)) aud.push('AC3');
    var ch = upper.match(/\b([257])\s*[.,]\s*([01])\b/);
    if (ch) aud.push(ch[1] + '.' + ch[2]);
    if (aud.length) badge(aud.join(' '), 4);
    if (/\b(DUAL[\s-]?AUDIO|MULTI[\s-]?AUDIO|MULTI)\b/.test(upper)) badge('Dual', 5);
    if (/\bHINDI\b/.test(upper)) badge('Hindi', 5);
    else if (/\bTAMIL\b/.test(upper)) badge('Tamil', 5);
    else if (/\bTELUGU\b/.test(upper)) badge('Telugu', 5);
    else if (/\bENGLISH\b/.test(upper)) badge('EN', 5);

    var sizeBytes = Number(bh.videoSize) > 0 ? Number(bh.videoSize) : 0;
    var sizeMatch = text.match(/(\d+(?:\.\d+)?)\s*(GB|MB)/i);
    var sizeLabel = sizeBytes > 0 ? formatSize(sizeBytes) : (sizeMatch ? (sizeMatch[1] + ' ' + sizeMatch[2].toUpperCase()) : '');
    if (sizeLabel) badge(sizeLabel, 6);
    var seedMatch = text.match(/(?:👤|S:|seed(?:er)?s?:?\s*)(\d+)/i);
    var seeds = seedMatch ? parseInt(seedMatch[1], 10) : 0;

    var isDirect = /^https?:\/\//i.test(url) && !/^https?:\/\/\/+/i.test(url);
    var isHls = isDirect && /(\.m3u8(\?|$)|\.mpd(\?|$)|HLS)/i.test(url + ' ' + text);
    var isDash = isDirect && /\.mpd(\?|$)/i.test(url);
    var isMagnet = !!s.infoHash || /^magnet:/i.test(url);
    var playable = isDirect && !isMagnet;
    if (isMagnet || s.infoHash) badge('Torrent', 7);
    else if (isHls) badge('HLS', 7);
    else if (isDash) badge('DASH', 7);
    else if (isDirect) badge('Direct', 7);

    if (playable) score += 2000;
    if (isHls) score += 25;
    if (bh.bingeGroup) score += 10;
    if (/\b(CAM|HDCAM|TS|TELESYNC|SCR)\b/.test(upper)) score -= 350;

    return {
      quality: quality,
      tags: tags,
      badges: badges,
      size: sizeLabel,
      sizeBytes: sizeBytes,
      seeds: seeds,
      isDirect: isDirect,
      isHls: isHls,
      isMagnet: isMagnet,
      playable: playable,
      score: score
    };
  }

  function rankStreams(streams) {
    return streams.slice().sort(function (a, b) {
      return (b.meta.score || 0) - (a.meta.score || 0);
    });
  }

  function fetchStreams(type, id, addons, onPart) {
    var sources = [];
    for (var i = 0; i < addons.length; i++) {
      if (addonSupportsResource(addons[i], 'stream', type, id)) {
        sources.push(addons[i]);
      }
    }
    if (!sources.length) return Promise.resolve([]);

    return Promise.all(sources.map(function (addon) {
      var base = baseUrlOf(addon.transportUrl);
      var url = base + '/stream/' + encodeURIComponent(type) + '/' + encodeURIComponent(id) + '.json';
      var addonName = (addon.manifest && addon.manifest.name) || 'Addon';
      var addonId = (addon.manifest && addon.manifest.id) || '';
      var isCs = addonId === 'local.origin.cloudstream' || /cloudstream/i.test(addonName);
      var timeout = isCs ? CLOUDSTREAM_TIMEOUT_MS : 14000;
      return httpJson(url, { timeout: timeout }).then(function (res) {
        var list = (res && Array.isArray(res.streams)) ? res.streams : [];
        var mapped = list.map(function (s, idx) {
          var meta = parseStreamMeta(s);
          return {
            id: addonName + '_' + idx,
            addonId: addonId || base,
            addonName: addonName,
            name: s.name || addonName,
            title: s.title || s.description || s.name || 'Stream',
            url: s.url || '',
            externalUrl: s.externalUrl || '',
            infoHash: s.infoHash || '',
            behaviorHints: s.behaviorHints || {},
            subtitles: Array.isArray(s.subtitles) ? s.subtitles : [],
            meta: meta
          };
        });
        console.info('[streams] ' + addonName + ': ' + mapped.length + ' stream(s)');
        if (typeof onPart === 'function') {
          try { onPart(rankStreams(mapped), addonName); } catch (e) { /* UI closed */ }
        }
        return mapped;
      }).catch(function (err) {
        console.warn('[streams] ' + addonName + (isCs ? ': timed out (6s) or failed' : ': failed') + ' — ' + (err && err.message ? err.message : ''));
        return [];
      });
    })).then(function (groups) {
      var flat = [];
      for (var i = 0; i < groups.length; i++) {
        for (var j = 0; j < groups[i].length; j++) flat.push(groups[i][j]);
      }
      return rankStreams(flat);
    });
  }

  function fetchSubtitles(type, id, addons) {
    var sources = [];
    for (var i = 0; i < addons.length; i++) {
      if (addonSupportsResource(addons[i], 'subtitles', type, id)) {
        sources.push(addons[i]);
      }
    }
    if (!sources.length) return Promise.resolve([]);
    return Promise.all(sources.map(function (addon) {
      var base = baseUrlOf(addon.transportUrl);
      var url = base + '/subtitles/' + encodeURIComponent(type) + '/' + encodeURIComponent(id) + '.json';
      var name = (addon.manifest && addon.manifest.name) || 'Addon';
      return httpJson(url, { timeout: 9000 }).then(function (res) {
        var subs = (res && Array.isArray(res.subtitles)) ? res.subtitles : [];
        return subs.filter(function (x) { return x && x.url; }).map(function (x) {
          return {
            id: x.id || x.url,
            lang: x.lang || 'und',
            label: (x.lang || 'Sub').toUpperCase() + ' · ' + name,
            url: x.url,
            addon: name
          };
        });
      }).catch(function () { return []; });
    })).then(function (groups) {
      var out = [];
      for (var i = 0; i < groups.length; i++) {
        for (var j = 0; j < groups[i].length; j++) out.push(groups[i][j]);
      }
      return out;
    });
  }

  /* ===== SRT / VTT Subtitle Parser ===== */
  function parseTimestamp(str) {
    var m = String(str || '').trim().match(/(?:(\d+):)?(\d{2}):(\d{2})[.,](\d{3})/);
    if (!m) return 0;
    var h = parseInt(m[1] || '0', 10);
    var mn = parseInt(m[2], 10);
    var s = parseInt(m[3], 10);
    var ms = parseInt(m[4], 10);
    return h * 3600 + mn * 60 + s + ms / 1000;
  }

  function parseSrt(raw) {
    var text = String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    text = text.replace(/^WEBVTT[^\n]*\n+/, '');
    var blocks = text.split(/\n{2,}/);
    var cues = [];
    for (var i = 0; i < blocks.length; i++) {
      var lines = blocks[i].trim().split('\n');
      if (!lines.length) continue;
      var timeIdx = 0;
      if (lines[0].indexOf('-->') === -1) timeIdx = 1;
      if (!lines[timeIdx] || lines[timeIdx].indexOf('-->') === -1) continue;
      var pair = lines[timeIdx].split('-->');
      var start = parseTimestamp(pair[0]);
      var end = parseTimestamp(pair[1]);
      var cueText = lines.slice(timeIdx + 1).join('\n')
        .replace(/<[^>]+>/g, '')
        .replace(/\{[^}]+\}/g, '')
        .trim();
      if (cueText && end > start) cues.push({ start: start, end: end, text: cueText });
    }
    return cues;
  }

  function findCue(cues, timeSec) {
    if (!cues || !cues.length) return '';
    var lo = 0, hi = cues.length - 1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      var c = cues[mid];
      if (timeSec < c.start) hi = mid - 1;
      else if (timeSec > c.end) lo = mid + 1;
      else return c.text;
    }
    return '';
  }

  CS.stremio = {
    STREMIO_API: STREMIO_API,
    CINEMETA: CINEMETA,
    normalizeAddonUrl: normalizeAddonUrl,
    baseUrlOf: baseUrlOf,
    httpJson: httpJson,
    httpText: httpText,
    headContentLength: headContentLength,
    login: login,
    getUser: getUser,
    createLinkCode: createLinkCode,
    pollLinkCode: pollLinkCode,
    syncAddons: syncAddons,
    pullLibrary: pullLibrary,
    pushLibraryItem: pushLibraryItem,
    fetchManifest: fetchManifest,
    addonSupportsResource: addonSupportsResource,
    normalizeItem: normalizeItem,
    buildCatalogDefs: buildCatalogDefs,
    fetchCatalog: fetchCatalog,
    fetchSearchAll: fetchSearchAll,
    fetchMeta: fetchMeta,
    formatSize: formatSize,
    parseStreamMeta: parseStreamMeta,
    rankStreams: rankStreams,
    fetchStreams: fetchStreams,
    fetchSubtitles: fetchSubtitles,
    parseSrt: parseSrt,
    findCue: findCue
  };
})(typeof window !== 'undefined' ? window : globalThis);
