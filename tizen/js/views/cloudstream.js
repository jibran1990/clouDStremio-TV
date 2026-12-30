/* clouDStremio Tizen — CloudStream (.cs3) Extensions Manager Screen */
(function (root) {
  'use strict';
  var CS = root.CS = root.CS || {};

  function openInputModal(title, desc, placeholder, okLabel, initialVal, onSubmit) {
    var overlay = document.getElementById('overlay-root');
    var prevZone = CS.router.getZone();
    var prevFocus = CS.router.getFocus();
    overlay.classList.add('active');
    overlay.innerHTML =
      '<div class="modal-backdrop center">' +
        '<div class="dialog-card">' +
          '<div class="dialog-title">' + CS.env.esc(title) + '</div>' +
          '<div class="dialog-body">' + CS.env.esc(desc) + '</div>' +
          '<input id="cs-dlg-in" class="tv-input focusable" type="text" placeholder="' + CS.env.esc(placeholder) + '" value="' + CS.env.esc(initialVal || '') + '">' +
          '<div class="dialog-actions">' +
            '<button class="btn btn-ghost focusable" id="cs-dlg-cancel">Cancel</button>' +
            '<button class="btn btn-primary focusable" id="cs-dlg-ok">' + CS.env.esc(okLabel || 'OK') + '</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    var input = overlay.querySelector('#cs-dlg-in');
    var cancel = overlay.querySelector('#cs-dlg-cancel');
    var ok = overlay.querySelector('#cs-dlg-ok');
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
      if (code === K.DOWN) { idx = 2; CS.router.setFocus(ok); }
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
    CS.app.setChrome(true, 'cloudstream');
    var esc = CS.env.esc;

    var tabs = [
      { id: 'extensions', label: 'Extensions' },
      { id: 'repos', label: 'Repositories' },
      { id: 'browse', label: 'Browse Repo' },
      { id: 'runner', label: 'Runner Bridge' }
    ];
    var tIdx = 0;
    var rIdx = 0;
    var zone = 'tabs';
    var tabBtns = [];
    var rowNodes = [];
    var browsePlugins = [];
    var browseRepoName = '';

    container.innerHTML =
      '<div class="screen screen-padded">' +
        '<div class="screen-title-row">' +
          '<div><h1 class="screen-title">CloudStream</h1><div class="screen-subtitle" id="cs-sub">Manage .cs3 extensions, repositories, and your Runner Bridge</div></div>' +
          '<button class="btn btn-sm btn-ghost focusable" id="cs-sync-btn">Sync Account</button>' +
        '</div>' +
        '<div class="settings-layout">' +
          '<div class="settings-tabs" id="cs-tabs"></div>' +
          '<div class="settings-pane" id="cs-pane"></div>' +
        '</div>' +
      '</div>';

    var subEl = container.querySelector('#cs-sub');
    var syncBtn = container.querySelector('#cs-sync-btn');
    var tabsEl = container.querySelector('#cs-tabs');
    var paneEl = container.querySelector('#cs-pane');

    function updateSubtitle() {
      var st = CS.cloudstream.getStatus();
      var store = CS.store.get();
      if (st.connected && st.info) {
        subEl.textContent = 'Runner Connected (' + st.url + ') · ' + (st.info.enabled || 0) + '/' + (st.info.installed || 0) + ' active · ' + (st.info.providers || 0) + ' provider(s)';
      } else {
        var cnt = (store.csPlugins || []).length;
        subEl.textContent = 'Runner Offline' + (cnt ? (' · ' + cnt + ' synced .cs3 extension(s)') : ' · Connect your Android clouDStremio LAN Runner to execute .cs3');
      }
    }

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

    function addBanner(html) {
      var box = CS.env.el('div', 'info-panel', html);
      box.style.fontSize = '18px';
      box.style.color = 'var(--text-dim)';
      paneEl.appendChild(box);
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

    function loadRepoIntoBrowse(repo) {
      tIdx = 2;
      rIdx = 0;
      browseRepoName = repo.name || repo.url;
      browsePlugins = [];
      renderTabs();
      paneEl.innerHTML = '<div class="loading-row"><div class="loading-dot"></div>Loading ' + esc(browseRepoName) + '…</div>';
      CS.cloudstream.fetchRepoPlugins(repo.url).then(function (data) {
        browseRepoName = (data.repo && data.repo.name) || browseRepoName;
        browsePlugins = data.plugins || [];
        renderPane();
        if (rowNodes.length) { zone = 'rows'; rIdx = 0; applyFocus(); }
      }).catch(function (err) {
        CS.env.toast(err.message || 'Failed to load repository', 3200);
        renderPane();
      });
    }

    function renderPane() {
      updateSubtitle();
      var tab = tabs[tIdx].id;
      var status = CS.cloudstream.getStatus();
      var st = CS.store.get();
      var plugins = st.csPlugins || [];
      var repos = st.csRepos || [];
      paneEl.innerHTML = '';
      rowNodes = [];

      if (tab === 'extensions') {
        if (!status.connected) {
          addBanner(
            '<strong style="color:#fff;">How .cs3 runs on Samsung Tizen TV:</strong> ' +
            'Tizen web apps cannot execute Android DEX bytecode natively, so clouDStremio connects to a <strong>CloudStream Runner Bridge</strong> ' +
            '(your Android clouDStremio app on the same Wi-Fi, e.g. <code>http://192.168.1.50:11470</code>) to run real .cs3 extensions and stream straight to AVPlay.'
          );
        }
        if (!plugins.length) {
          addRow('No .cs3 Extensions Yet', 'Pull from Stremio sync, connect your Runner Bridge, or browse a repository.', 'Go to Repos', function () {
            tIdx = 1; rIdx = 0; renderTabs(); renderPane(); applyFocus();
          });
        } else {
          plugins.forEach(function (p) {
            var meta = [p.language, (p.tvTypes || []).join('/')].filter(Boolean).join(' · ');
            var desc = (meta ? meta + ' · ' : '') + (p.description || ('v' + (p.version || 1)));
            var label = status.connected ? (p.enabled ? 'ON' : 'OFF') : (p.enabled ? 'Synced (ON)' : 'Synced (OFF)');
            addRow(p.name + ' (v' + (p.version || 1) + ')', desc, label, function () {
              if (!status.connected) {
                CS.env.toast('Connect Runner Bridge to toggle/run .cs3 extensions', 3000);
                return;
              }
              CS.cloudstream.togglePlugin(p.internalName, !p.enabled).then(function () {
                CS.env.toast((!p.enabled ? 'Enabled ' : 'Disabled ') + p.name);
                renderPane(); applyFocus();
              }).catch(function (e) { CS.env.toast(e.message || 'Toggle failed'); });
            });
            if (status.connected) {
              addRow('Uninstall ' + p.name, 'Remove this .cs3 extension from the Runner Bridge', 'Remove', function () {
                CS.cloudstream.removePlugin(p.internalName).then(function () {
                  CS.env.toast('Removed ' + p.name);
                  rIdx = Math.max(0, rIdx - 1);
                  renderPane(); applyFocus();
                }).catch(function (e) { CS.env.toast(e.message || 'Remove failed'); });
              }, true);
            }
          });
        }
      } else if (tab === 'repos') {
        addRow('+ Add CloudStream Repository', 'Paste a CloudStream repo JSON URL (raw GitHub or direct JSON)', 'Add Repo', function () {
          openInputModal('Add CloudStream Repo', 'Enter the CloudStream repository manifest URL (.json).', 'https://raw.githubusercontent.com/.../repo.json', 'Add Repo', '', function (raw) {
            CS.env.toast('Adding repository…', 1800);
            CS.cloudstream.addRepo(raw).then(function (r) {
              CS.env.toast('Added ' + (r.name || 'repository'));
              renderPane(); applyFocus();
            }).catch(function (e) { CS.env.toast(e.message || 'Failed to add repo', 3400); });
          });
        });
        repos.forEach(function (repo) {
          addRow(repo.name || 'Repository', repo.url + (repo.pluginCount ? (' · ' + repo.pluginCount + ' plugins') : ''), 'Browse →', function () {
            loadRepoIntoBrowse(repo);
          });
          addRow('Remove ' + (repo.name || 'Repo'), 'Remove this repository from list', 'Remove', function () {
            CS.cloudstream.removeRepo(repo.url).then(function () {
              rIdx = Math.max(0, rIdx - 1);
              renderPane(); applyFocus();
            });
          }, true);
        });
      } else if (tab === 'browse') {
        if (!browsePlugins.length) {
          addBanner('Pick a repository from the <strong>Repositories</strong> tab to browse its available <code>.cs3</code> extensions directly on your TV.');
          if (repos.length) {
            repos.forEach(function (repo) {
              addRow('Browse ' + (repo.name || 'Repository'), repo.url, 'Open', function () {
                loadRepoIntoBrowse(repo);
              });
            });
          } else {
            addRow('Open Repositories Tab', 'Add a CloudStream repository URL first', 'Open', function () {
              tIdx = 1; rIdx = 0; renderTabs(); renderPane(); applyFocus();
            });
          }
        } else {
          addBanner('Showing <strong>' + browsePlugins.length + '</strong> extension(s) from <strong>' + esc(browseRepoName) + '</strong>.' +
            (status.connected ? ' Press OK to install on your Runner Bridge.' : ' Connect a Runner Bridge first to install & execute .cs3.'));
          browsePlugins.slice(0, 80).forEach(function (p) {
            var installed = plugins.some(function (x) { return x.internalName === p.internalName; });
            var meta = [p.language, (p.tvTypes || []).join('/')].filter(Boolean).join(' · ');
            var action = installed ? 'Update' : (status.connected ? 'Install' : 'Need Runner');
            addRow(p.name + ' (v' + (p.version || 1) + ')', (meta ? meta + ' · ' : '') + (p.description || ''), action, function () {
              if (!status.connected) {
                CS.env.toast('Connect your Runner Bridge first (Runner Bridge tab)', 3200);
                tIdx = 3; rIdx = 0; renderTabs(); renderPane(); applyFocus();
                return;
              }
              CS.env.toast('Installing ' + p.name + '…', 2500);
              CS.cloudstream.installPlugin(p).then(function () {
                CS.env.toast('Installed ' + p.name + ' — live in Home & Sources!');
                renderPane(); applyFocus();
              }).catch(function (e) { CS.env.toast(e.message || 'Install failed', 3800); });
            });
          });
        }
      } else if (tab === 'runner') {
        if (status.connected) {
          addBanner('<strong style="color:#34d399;">Connected</strong> to <code>' + esc(status.url) + '</code>. Its <code>/manifest.json</code> is mounted as an active addon — all enabled .cs3 providers now appear inside Home, Search, and Sources.');
          addRow('Refresh Runner State', 'Re-fetch repositories, extensions, and live manifest', 'Refresh', function () {
            CS.cloudstream.refreshFromBridge().then(function () {
              CS.env.toast('Runner refreshed');
              renderPane(); applyFocus();
            });
          });
          addRow('Change Runner URL', 'Switch to another LAN/self-hosted Runner address', status.url, function () {
            openInputModal('Runner Bridge URL', 'Enter the LAN URL of clouDStremio Android (port 11470).', 'http://192.168.1.50:11470', 'Connect', status.url, doConnect);
          });
          addRow('Disconnect Runner', 'Unmount the CloudStream bridge addon from this TV', 'Disconnect', function () {
            CS.cloudstream.disconnectBridge();
            CS.env.toast('Runner disconnected');
            renderPane(); applyFocus();
          }, true);
        } else {
          addBanner(
            'Run real <strong>.cs3</strong> extensions on your Android phone/TV box running <strong>clouDStremio</strong> (same Wi-Fi network), then connect here. ' +
            'The built-in bridge listens on port <code>11470</code> and exposes all installed CloudStream extensions as a live Stremio addon.'
          );
          addRow('Connect Runner Bridge', 'Enter http://<android-lan-ip>:11470', 'Connect', function () {
            openInputModal('Runner Bridge URL', 'Enter the LAN URL of clouDStremio Android (port 11470).', 'http://192.168.1.50:11470', 'Connect', st.csBridgeUrl || 'http://192.168.1.', doConnect);
          });
          addRow('Add Standalone HTTP Addon Instead', 'Use Ayzaanflix, Comet, or MediaFusion with no phone needed', 'Open Settings', function () {
            CS.app.go('settings');
          });
        }
      }
    }

    function doConnect(rawUrl) {
      CS.env.toast('Connecting to Runner Bridge…', 2000);
      CS.cloudstream.connectBridge(rawUrl).then(function (info) {
        CS.env.toast('Connected! ' + (info.providers || 0) + ' CloudStream provider(s) live.', 3200);
        renderPane(); applyFocus();
      }).catch(function (e) {
        CS.env.toast('Could not connect: ' + (e.message || 'Unreachable'), 4000);
      });
    }

    function applyFocus() {
      if (zone === 'sync') CS.router.setFocus(syncBtn);
      else if (zone === 'tabs' && tabBtns[tIdx]) CS.router.setFocus(tabBtns[tIdx]);
      else if (zone === 'rows' && rowNodes[rIdx]) CS.router.setFocus(rowNodes[rIdx]);
      else CS.router.setFocus(tabBtns[tIdx]);
    }

    syncBtn.addEventListener('click', function () {
      CS.env.toast('Pulling CloudStream sync…', 1800);
      CS.cloudstream.pullSyncSnapshot().then(function (snap) {
        if (!snap) CS.env.toast('No CloudStream backup found in Stremio account');
        else CS.env.toast('Synced ' + (snap.repos ? snap.repos.length : 0) + ' repo(s), ' + (snap.installed ? snap.installed.length : 0) + ' extension(s)');
        renderPane();
      }).catch(function (e) {
        CS.env.toast(e.message || 'Sync failed', 3200);
      });
    });

    CS.router.setZone('content');
    CS.router.setContentHandler(function (code) {
      var K = CS.env.KEYS;
      if (zone === 'sync') {
        if (code === K.DOWN) { zone = 'tabs'; applyFocus(); }
        else if (code === K.LEFT) { zone = 'tabs'; applyFocus(); }
        else if (code === K.ENTER) syncBtn.click();
        else if (code === K.RETURN || code === K.ESC || code === K.BACK_WEB) CS.app.focusSidebar('cloudstream');
        return;
      }
      if (zone === 'tabs') {
        if (code === K.DOWN) { tIdx = Math.min(tabBtns.length - 1, tIdx + 1); rIdx = 0; renderTabs(); renderPane(); applyFocus(); }
        else if (code === K.UP) {
          if (tIdx === 0) { zone = 'sync'; applyFocus(); }
          else { tIdx--; rIdx = 0; renderTabs(); renderPane(); applyFocus(); }
        } else if (code === K.RIGHT && rowNodes.length) { zone = 'rows'; rIdx = 0; applyFocus(); }
        else if (code === K.LEFT || code === K.RETURN || code === K.ESC || code === K.BACK_WEB) CS.app.focusSidebar('cloudstream');
        else if (code === K.ENTER && rowNodes.length) { zone = 'rows'; rIdx = 0; applyFocus(); }
        return;
      }
      if (code === K.DOWN) { rIdx = Math.min(rowNodes.length - 1, rIdx + 1); applyFocus(); }
      else if (code === K.UP) {
        if (rIdx > 0) { rIdx--; applyFocus(); }
        else { zone = 'sync'; applyFocus(); }
      } else if (code === K.LEFT || code === K.RETURN || code === K.ESC || code === K.BACK_WEB) { zone = 'tabs'; applyFocus(); }
      else if (code === K.ENTER && rowNodes[rIdx]) rowNodes[rIdx].click();
    });

    renderTabs();
    renderPane();
    applyFocus();

    /* Background health check */
    if (CS.store.get().csBridgeUrl) {
      CS.cloudstream.checkBridgeSilently().then(function (ok) {
        if (ok) CS.cloudstream.refreshFromBridge().then(function () { renderPane(); });
      });
    }
  }

  function unmount() {}

  CS.views = CS.views || {};
  CS.views.cloudstream = { mount: mount, unmount: unmount };
})(typeof window !== 'undefined' ? window : globalThis);
