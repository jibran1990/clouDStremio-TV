/* clouDStremio Tizen — Settings Screen (Account, Addons, Playback, Appearance, About) */
(function (root) {
  'use strict';
  var CS = root.CS = root.CS || {};

  var THEMES = [
    { id: 'default', label: 'Cyan / Purple' },
    { id: 'emerald', label: 'Emerald / Sky' },
    { id: 'violet', label: 'Violet / Indigo' },
    { id: 'crimson', label: 'Crimson / Coral' },
    { id: 'amber', label: 'Amber / Gold' }
  ];

  function promptModal(title, placeholder, onSubmit) {
    var overlay = document.getElementById('overlay-root');
    var prevZone = CS.router.getZone();
    var prevFocus = CS.router.getFocus();
    overlay.classList.add('active');
    overlay.innerHTML =
      '<div class="modal-backdrop center">' +
        '<div class="dialog-card">' +
          '<div class="dialog-title">' + CS.env.esc(title) + '</div>' +
          '<div class="dialog-body">Enter the manifest URL (supports https:// and stremio://, e.g. Ayzaanflix or any Stremio HTTP addon).</div>' +
          '<input id="dlg-input" class="tv-input focusable" type="text" placeholder="' + CS.env.esc(placeholder) + '">' +
          '<div class="dialog-actions">' +
            '<button class="btn btn-ghost focusable" id="dlg-cancel">Cancel</button>' +
            '<button class="btn btn-primary focusable" id="dlg-ok">Add Addon</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    var input = overlay.querySelector('#dlg-input');
    var cancel = overlay.querySelector('#dlg-cancel');
    var ok = overlay.querySelector('#dlg-ok');
    var list = [input, cancel, ok];
    var idx = 0;

    function close() {
      overlay.innerHTML = '';
      overlay.classList.remove('active');
      CS.router.setOverlayHandler(null);
      CS.router.setZone(prevZone);
      if (prevFocus) CS.router.setFocus(prevFocus, { noScroll: true });
    }

    cancel.addEventListener('click', close);
    ok.addEventListener('click', function () {
      var val = (input.value || '').trim();
      close();
      if (val) onSubmit(val);
    });

    CS.router.setZone('overlay');
    CS.router.setFocus(input);
    CS.router.setOverlayHandler(function (code) {
      var K = CS.env.KEYS;
      if (code === K.RETURN || code === K.ESC || code === K.BACK_WEB) { close(); return; }
      if (code === K.DOWN) { idx = Math.min(2, idx === 0 ? 2 : idx); CS.router.setFocus(list[idx]); }
      else if (code === K.UP) { idx = 0; CS.router.setFocus(input); }
      else if (code === K.LEFT && idx === 2) { idx = 1; CS.router.setFocus(cancel); }
      else if (code === K.RIGHT && idx === 1) { idx = 2; CS.router.setFocus(ok); }
      else if (code === K.ENTER) {
        if (idx === 0) {
          if (document.activeElement === input) { input.blur(); ok.click(); }
          else input.focus();
        } else list[idx].click();
      }
    });
  }

  function mount(container) {
    CS.app.setChrome(true, 'settings');
    var esc = CS.env.esc;

    var tabs = [
      { id: 'account', label: 'Account & Sync' },
      { id: 'addons', label: 'Addons' },
      { id: 'playback', label: 'Playback' },
      { id: 'appearance', label: 'Appearance' },
      { id: 'about', label: 'About TV' }
    ];
    var tIdx = 0;
    var rIdx = 0;
    var zone = 'tabs'; /* 'tabs' | 'rows' */
    var tabBtns = [];
    var rowNodes = [];

    container.innerHTML =
      '<div class="screen screen-padded">' +
        '<div class="screen-title-row">' +
          '<div><h1 class="screen-title">Settings</h1><div class="screen-subtitle">clouDStremio for Samsung Tizen TV</div></div>' +
        '</div>' +
        '<div class="settings-layout">' +
          '<div class="settings-tabs" id="set-tabs"></div>' +
          '<div class="settings-pane" id="set-pane"></div>' +
        '</div>' +
      '</div>';

    var tabsEl = container.querySelector('#set-tabs');
    var paneEl = container.querySelector('#set-pane');

    function addRow(title, desc, value, onClick, danger) {
      var row = CS.env.el('div', 'setting-row focusable');
      row.innerHTML =
        '<div class="setting-info">' +
          '<div class="setting-name"' + (danger ? ' style="color:#fda4af;"' : '') + '>' + esc(title) + '</div>' +
          (desc ? '<div class="setting-desc">' + esc(desc) + '</div>' : '') +
        '</div>' +
        '<div class="setting-val">' + esc(value || '') + '</div>';
      row.addEventListener('click', onClick);
      paneEl.appendChild(row);
      rowNodes.push(row);
    }

    function renderTabs() {
      tabsEl.innerHTML = '';
      tabBtns = [];
      tabs.forEach(function (t, i) {
        var b = CS.env.el('button', 'settings-tab focusable' + (i === tIdx ? ' active' : ''), esc(t.label));
        b.addEventListener('click', function () {
          tIdx = i;
          rIdx = 0;
          renderTabs();
          renderPane();
        });
        tabsEl.appendChild(b);
        tabBtns.push(b);
      });
    }

    function renderPane() {
      var tab = tabs[tIdx].id;
      var st = CS.store.get();
      var cfg = st.settings;
      paneEl.innerHTML = '';
      rowNodes = [];

      if (tab === 'account') {
        if (st.authKey && st.user) {
          addRow('Signed In', st.user.email || 'Stremio account', 'Connected', function () {});
          addRow('Sync Addons & Library', 'Pull latest addons and watchlist from Stremio', 'Sync Now', function () {
            CS.env.toast('Syncing account…', 1800);
            Promise.all([
              CS.stremio.syncAddons(st.authKey).then(function (a) { if (a.length) st.addons = a; }),
              CS.stremio.pullLibrary(st.authKey).then(function (l) { st.library = l || []; })
            ]).then(function () {
              CS.store.save();
              CS.views.home.invalidate();
              CS.env.toast('Account synced!');
              renderPane();
            }).catch(function (e) { CS.env.toast(e.message || 'Sync failed'); });
          });
          addRow('Sign Out', 'Remove Stremio account from this TV', 'Sign Out', function () {
            CS.store.clearAuth();
            CS.views.home.invalidate();
            CS.app.go('login');
          }, true);
        } else {
          addRow('Sign In with Stremio', 'Scan QR code or enter email/password to sync addons & library', 'Sign In', function () {
            CS.app.go('login');
          });
        }
      } else if (tab === 'addons') {
        addRow('CloudStream (.cs3) Extensions', 'Manage repositories, synced .cs3 extensions, and Runner Bridge', 'Open →', function () {
          CS.app.go('cloudstream');
        });
        addRow('+ Add Stremio HTTP Addon', 'Install Ayzaanflix, Torrentio, Comet, MediaFusion, or any LAN bridge URL', 'Add URL', function () {
          promptModal('Add Stremio Addon', 'https://your-addon.vercel.app/manifest.json', function (raw) {
            CS.env.toast('Fetching addon manifest…', 2000);
            CS.stremio.fetchManifest(raw).then(function (addon) {
              CS.store.addCustomAddon(addon);
              CS.views.home.invalidate();
              CS.env.toast('Added ' + addon.manifest.name);
              renderPane();
            }).catch(function (e) {
              CS.env.toast(e.message || 'Invalid addon URL', 3500);
            });
          });
        });

        var addons = CS.store.allAddons();
        addons.forEach(function (a) {
          var key = CS.store.addonKey(a);
          var on = CS.store.isAddonEnabled(a);
          var isCustom = CS.store.isCustomAddon(key);
          var name = (a.manifest && a.manifest.name) || key;
          var ver = (a.manifest && a.manifest.version) ? ('v' + a.manifest.version) : '';
          addRow(name + (ver ? ' (' + ver + ')' : ''), a.transportUrl + (isCustom ? ' · Press again to toggle' : ''), on ? 'ON' : 'OFF', function () {
            CS.store.toggleAddon(a);
            CS.views.home.invalidate();
            renderPane();
            if (zone === 'rows' && rowNodes[rIdx]) CS.router.setFocus(rowNodes[rIdx]);
          });
          if (isCustom) {
            addRow('Remove ' + name, 'Remove this custom addon from this TV', 'Remove', function () {
              CS.store.removeCustomAddon(key);
              CS.views.home.invalidate();
              rIdx = Math.max(0, rIdx - 1);
              renderPane();
              if (zone === 'rows' && rowNodes[rIdx]) CS.router.setFocus(rowNodes[rIdx]);
            }, true);
          }
        });
      } else if (tab === 'playback') {
        addRow('Auto-Play Next Episode', 'Show countdown card near the end of series episodes', cfg.autoPlayNext ? 'ON' : 'OFF', function () {
          CS.store.updateSetting('autoPlayNext', !cfg.autoPlayNext); renderPane(); applyFocus();
        });
        addRow('Auto-Fallback Dead Streams', 'Automatically try next ranked stream if playback fails', cfg.autoFallback ? 'ON' : 'OFF', function () {
          CS.store.updateSetting('autoFallback', !cfg.autoFallback); renderPane(); applyFocus();
        });
        addRow('Resume Playback', 'Continue movies & episodes where you left off', cfg.resumePlayback ? 'ON' : 'OFF', function () {
          CS.store.updateSetting('resumePlayback', !cfg.resumePlayback); renderPane(); applyFocus();
        });
        addRow('Blur Unwatched Spoilers', 'Hide episode thumbnails and descriptions until watched', cfg.spoilerBlur ? 'ON' : 'OFF', function () {
          CS.store.updateSetting('spoilerBlur', !cfg.spoilerBlur); renderPane(); applyFocus();
        });
        addRow('Seek Skip Interval', 'Seconds jumped with Left/Right/RW/FF', (cfg.skipSec || 15) + 's', function () {
          var opts = [10, 15, 30, 60];
          var next = opts[(opts.indexOf(cfg.skipSec || 15) + 1) % opts.length];
          CS.store.updateSetting('skipSec', next); renderPane(); applyFocus();
        });
        addRow('Subtitle Font Size', 'Size for external SRT/VTT subtitle overlay', (cfg.subSize || 42) + 'px', function () {
          var opts = [34, 42, 50, 58, 66];
          var next = opts[(opts.indexOf(cfg.subSize || 42) + 1) % opts.length];
          CS.store.updateSetting('subSize', next); renderPane(); applyFocus();
        });
        addRow('Subtitle Color', 'Text color for external subtitles', cfg.subColor === '#fde047' ? 'Yellow' : 'White', function () {
          CS.store.updateSetting('subColor', cfg.subColor === '#fde047' ? '#ffffff' : '#fde047'); renderPane(); applyFocus();
        });
      } else if (tab === 'appearance') {
        var curTheme = THEMES.filter(function (x) { return x.id === (cfg.theme || 'default'); })[0] || THEMES[0];
        addRow('Accent Color Theme', 'Customize focus ring and button gradient across the app', curTheme.label, function () {
          var idx = THEMES.indexOf(curTheme);
          var next = THEMES[(idx + 1) % THEMES.length];
          CS.store.updateSetting('theme', next.id); renderPane(); applyFocus();
        });
        addRow('Clock Format', 'Used in the top bar and player ends-at display', cfg.use24h ? '24-hour' : '12-hour', function () {
          CS.store.updateSetting('use24h', !cfg.use24h); CS.app.updateClock(); renderPane(); applyFocus();
        });
        addRow('Clear Local Cache & History', 'Clears playback resume markers and recent searches', 'Clear', function () {
          CS.store.clearCache();
          CS.views.home.invalidate();
          CS.env.toast('Local cache cleared');
        }, true);
      } else if (tab === 'about') {
        var info = CS.env.getDeviceInfo();
        paneEl.innerHTML =
          '<div class="info-panel">' +
            '<div class="info-kv"><span>Application</span><span>clouDStremio for Tizen TV</span></div>' +
            '<div class="info-kv"><span>Version</span><span>v' + esc(CS.env.VERSION) + '</span></div>' +
            '<div class="info-kv"><span>Package ID</span><span>' + esc(CS.env.APP_ID) + '</span></div>' +
            '<div class="info-kv"><span>Platform</span><span>' + esc(info.platform) + '</span></div>' +
            '<div class="info-kv"><span>Video Engine</span><span>' + (info.avplay ? 'Samsung AVPlay (Hardware)' : 'HTML5 Video (Preview)') + '</span></div>' +
            '<div class="info-kv"><span>TV Model</span><span>' + esc(info.model) + '</span></div>' +
            '<div class="info-kv"><span>Tizen Version</span><span>' + esc(info.tizenVersion) + '</span></div>' +
            '<div class="info-kv"><span>Firmware</span><span>' + esc(info.firmware) + '</span></div>' +
            '<div class="info-kv"><span>UHD / HDR Panel</span><span>' + (info.uhd ? '4K UHD' : 'FHD') + (info.hdr ? ' · HDR' : '') + '</span></div>' +
          '</div>' +
          '<div class="info-panel" style="color:var(--text-dim);font-size:18px;">' +
            'clouDStremio for Tizen TV supports Stremio account sync, Cinemeta, any Stremio HTTP addon (such as Ayzaanflix, Comet, or MediaFusion), ' +
            'and real <strong>CloudStream (.cs3) extensions</strong> via the built-in <strong>CloudStream</strong> screen (synced through <code>cloudstremio:sync</code> and executed via your Android clouDStremio LAN Runner Bridge on port 11470).' +
          '</div>';
      }
    }

    function applyFocus() {
      if (zone === 'tabs' && tabBtns[tIdx]) CS.router.setFocus(tabBtns[tIdx]);
      else if (zone === 'rows' && rowNodes[rIdx]) CS.router.setFocus(rowNodes[rIdx]);
      else CS.router.setFocus(tabBtns[tIdx]);
    }

    CS.router.setZone('content');
    CS.router.setContentHandler(function (code) {
      var K = CS.env.KEYS;
      if (zone === 'tabs') {
        if (code === K.DOWN) { tIdx = Math.min(tabBtns.length - 1, tIdx + 1); rIdx = 0; renderTabs(); renderPane(); applyFocus(); }
        else if (code === K.UP) { tIdx = Math.max(0, tIdx - 1); rIdx = 0; renderTabs(); renderPane(); applyFocus(); }
        else if (code === K.RIGHT && rowNodes.length) { zone = 'rows'; rIdx = 0; applyFocus(); }
        else if (code === K.LEFT || code === K.RETURN || code === K.ESC || code === K.BACK_WEB) CS.app.focusSidebar('settings');
        else if (code === K.ENTER && rowNodes.length) { zone = 'rows'; rIdx = 0; applyFocus(); }
        return;
      }
      if (code === K.DOWN) { rIdx = Math.min(rowNodes.length - 1, rIdx + 1); applyFocus(); }
      else if (code === K.UP) { rIdx = Math.max(0, rIdx - 1); applyFocus(); }
      else if (code === K.LEFT || code === K.RETURN || code === K.ESC || code === K.BACK_WEB) { zone = 'tabs'; applyFocus(); }
      else if (code === K.ENTER && rowNodes[rIdx]) rowNodes[rIdx].click();
    });

    renderTabs();
    renderPane();
    applyFocus();
  }

  function unmount() {}

  CS.views = CS.views || {};
  CS.views.settings = { mount: mount, unmount: unmount };
})(typeof window !== 'undefined' ? window : globalThis);
