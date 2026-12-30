/* clouDStremio Tizen — Application Bootstrap, Sidebar & Screen Manager */
(function (root) {
  'use strict';
  var CS = root.CS = root.CS || {};

  var currentName = '';
  var currentParams = null;
  var historyStack = [];
  var navItems = [];
  var navIdx = 0;
  var sidebarEl = null;
  var topbarEl = null;
  var clockEl = null;
  var accountEl = null;
  var screenRoot = null;
  var clockTimer = null;

  function populateIcons() {
    var nodes = document.querySelectorAll('[data-icon]');
    for (var i = 0; i < nodes.length; i++) {
      var name = nodes[i].getAttribute('data-icon');
      if (CS.env.ICONS[name]) nodes[i].innerHTML = CS.env.ICONS[name];
    }
  }

  function updateClock() {
    if (!clockEl) return;
    clockEl.textContent = CS.env.formatClock(new Date(), CS.store.get().settings.use24h);
  }

  function setChrome(visible, activeNav) {
    if (visible) {
      sidebarEl.classList.remove('hidden');
      topbarEl.classList.remove('hidden');
      var st = CS.store.get();
      if (st.user && st.user.email) {
        accountEl.textContent = st.user.email;
        accountEl.classList.remove('hidden');
      } else if (st.guestMode) {
        accountEl.textContent = 'Guest Mode';
        accountEl.classList.remove('hidden');
      } else {
        accountEl.classList.add('hidden');
      }
    } else {
      sidebarEl.classList.add('hidden');
      sidebarEl.classList.remove('expanded');
      topbarEl.classList.add('hidden');
    }
    navItems.forEach(function (btn, i) {
      var nav = btn.getAttribute('data-nav');
      if (nav === activeNav) {
        btn.classList.add('active');
        navIdx = i;
      } else {
        btn.classList.remove('active');
      }
    });
  }

  function collapseSidebar() {
    sidebarEl.classList.remove('expanded');
  }

  function focusSidebar(fromNav) {
    sidebarEl.classList.add('expanded');
    if (fromNav) {
      for (var i = 0; i < navItems.length; i++) {
        if (navItems[i].getAttribute('data-nav') === fromNav) { navIdx = i; break; }
      }
    }
    CS.router.setZone('sidebar');
    CS.router.setFocus(navItems[navIdx], { noScroll: true });
  }

  function returnFromSidebar() {
    collapseSidebar();
    CS.router.setZone('content');
    var last = CS.router.getLastContentFocus();
    if (last && screenRoot.contains(last)) {
      CS.router.setFocus(last, { noScroll: true });
    } else {
      var first = screenRoot.querySelector('.focusable');
      if (first) CS.router.setFocus(first, { noScroll: true });
    }
  }

  function mountView(name, params) {
    if (currentName && CS.views[currentName] && typeof CS.views[currentName].unmount === 'function') {
      CS.views[currentName].unmount();
    }
    collapseSidebar();
    currentName = name;
    currentParams = params || null;
    screenRoot.innerHTML = '';
    if (CS.views[name] && typeof CS.views[name].mount === 'function') {
      CS.views[name].mount(screenRoot, params);
    }
  }

  function go(name, params, skipHistory) {
    if (!skipHistory && currentName && currentName !== name && currentName !== 'login') {
      historyStack.push({ name: currentName, params: currentParams });
      if (historyStack.length > 12) historyStack.shift();
    }
    mountView(name, params);
  }

  function back() {
    if (historyStack.length) {
      var prev = historyStack.pop();
      mountView(prev.name, prev.params);
      return;
    }
    if (currentName !== 'home') {
      mountView('home');
    } else {
      CS.env.exitApp();
    }
  }

  function openDetail(item, autoplay) {
    go('detail', { item: item, autoplay: !!autoplay });
  }

  function playDirectUrl(url, title) {
    CS.views.playerView.open({
      id: 'direct:' + Date.now(),
      videoId: 'direct:' + Date.now(),
      type: 'movie',
      name: title || 'Direct Stream',
      episodeTitle: url.slice(0, 72)
    }, [{
      addonName: 'Direct URL',
      title: url,
      url: url,
      behaviorHints: {},
      subtitles: [],
      meta: CS.stremio.parseStreamMeta({ url: url, name: 'Direct' })
    }]);
  }

  function toggleLibrary(item) {
    if (!item || !item.id) return;
    var already = CS.store.inLibrary(item.id);
    var doc = {
      _id: item.id,
      name: item.name || item.id,
      type: item.type || 'movie',
      poster: item.poster || '',
      posterShape: item.shape === 'landscape' ? 'landscape' : 'poster',
      removed: already,
      temp: false,
      _ctime: new Date().toISOString(),
      _mtime: new Date().toISOString()
    };
    CS.store.upsertLibraryItem(doc);
    var authKey = CS.store.get().authKey;
    if (authKey) CS.stremio.pushLibraryItem(authKey, doc);
    CS.env.toast(already ? 'Removed from Library' : 'Added to Library', 1800);
  }

  function onSignedIn() {
    historyStack = [];
    CS.views.home.invalidate();
    mountView('home');
  }

  function reFocusCurrent() {
    var last = CS.router.getLastContentFocus();
    if (last && screenRoot.contains(last)) CS.router.setFocus(last, { noScroll: true });
    else {
      var first = screenRoot.querySelector('.focusable');
      if (first) CS.router.setFocus(first, { noScroll: true });
    }
  }

  function backgroundSync() {
    var st = CS.store.get();
    if (!st.authKey) return;
    CS.stremio.syncAddons(st.authKey).then(function (addons) {
      if (addons && addons.length) {
        st.addons = addons;
        CS.store.save();
        CS.views.home.invalidate();
      }
    }).catch(function () { /* keep cached */ });
    CS.stremio.pullLibrary(st.authKey).then(function (lib) {
      if (lib && lib.length) {
        st.library = lib;
        CS.store.save();
      }
    }).catch(function () { /* keep cached */ });
  }

  function init() {
    CS.env.scaleStage();
    root.addEventListener('resize', CS.env.scaleStage);
    CS.env.registerKeys();
    CS.store.load();
    CS.router.init();

    sidebarEl = document.getElementById('sidebar');
    topbarEl = document.getElementById('topbar');
    clockEl = document.getElementById('topbar-clock');
    accountEl = document.getElementById('topbar-account');
    screenRoot = document.getElementById('screen-root');
    navItems = Array.prototype.slice.call(document.querySelectorAll('#sidebar-items .nav-item'));

    populateIcons();
    updateClock();
    clockTimer = setInterval(updateClock, 20000);

    navItems.forEach(function (btn, i) {
      btn.addEventListener('click', function () {
        navIdx = i;
        var target = btn.getAttribute('data-nav');
        historyStack = [];
        mountView(target);
      });
    });

    CS.router.setSidebarHandler(function (code) {
      var K = CS.env.KEYS;
      if (code === K.DOWN) {
        navIdx = Math.min(navItems.length - 1, navIdx + 1);
        CS.router.setFocus(navItems[navIdx], { noScroll: true });
      } else if (code === K.UP) {
        navIdx = Math.max(0, navIdx - 1);
        CS.router.setFocus(navItems[navIdx], { noScroll: true });
      } else if (code === K.RIGHT) {
        returnFromSidebar();
      } else if (code === K.ENTER) {
        navItems[navIdx].click();
      } else if (code === K.RETURN || code === K.ESC || code === K.BACK_WEB) {
        if (currentName === 'home') CS.env.exitApp();
        else returnFromSidebar();
      }
    });

    var st = CS.store.get();
    var startView = (st.authKey || st.guestMode) ? 'home' : 'login';
    mountView(startView);
    if (st.authKey) backgroundSync();
    if (st.csBridgeUrl && CS.cloudstream && CS.cloudstream.checkBridgeSilently) {
      CS.cloudstream.checkBridgeSilently();
    }

    setTimeout(function () {
      var splash = document.getElementById('splash');
      if (splash) {
        splash.classList.add('fade-out');
        setTimeout(function () { splash.classList.add('hidden'); }, 380);
      }
    }, 650);
  }

  CS.app = {
    init: init,
    go: go,
    back: back,
    setChrome: setChrome,
    focusSidebar: focusSidebar,
    openDetail: openDetail,
    playDirectUrl: playDirectUrl,
    toggleLibrary: toggleLibrary,
    onSignedIn: onSignedIn,
    reFocusCurrent: reFocusCurrent,
    updateClock: updateClock
  };

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
  }
})(typeof window !== 'undefined' ? window : globalThis);
