/* clouDStremio Tizen — Remote Control D-Pad Focus & Navigation Router */
(function (root) {
  'use strict';
  var CS = root.CS = root.CS || {};

  var currentFocus = null;
  var activeZone = 'content'; /* 'sidebar' | 'content' | 'overlay' */
  var contentHandler = null;
  var overlayHandler = null;
  var sidebarHandler = null;
  var lastContentFocus = null;

  function setFocus(el, opts) {
    opts = opts || {};
    if (!el || !el.classList) return;
    if (currentFocus && currentFocus !== el) {
      currentFocus.classList.remove('focused');
      if (currentFocus.tagName === 'INPUT' && document.activeElement === currentFocus) {
        try { currentFocus.blur(); } catch (e) { /* ignore */ }
      }
    }
    currentFocus = el;
    el.classList.add('focused');
    if (activeZone === 'content') lastContentFocus = el;
    if (!opts.noScroll && typeof el.scrollIntoView === 'function') {
      try {
        el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
      } catch (e) {
        try { el.scrollIntoView(false); } catch (e2) { /* ignore */ }
      }
    }
    if (typeof opts.onFocus === 'function') opts.onFocus(el);
  }

  function clearFocus() {
    if (currentFocus) currentFocus.classList.remove('focused');
    currentFocus = null;
  }

  function moveInList(list, idx, delta) {
    if (!list || !list.length) return -1;
    var next = Math.max(0, Math.min(list.length - 1, idx + delta));
    setFocus(list[next]);
    return next;
  }

  function centerOf(el) {
    var r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, r: r };
  }

  /* Directional spatial navigation fallback across visible .focusable elements inside container */
  function moveSpatial(container, dir) {
    if (!container) return null;
    var nodes = Array.prototype.slice.call(container.querySelectorAll('.focusable'))
      .filter(function (n) { return !n.classList.contains('hidden') && n.offsetParent !== null; });
    if (!nodes.length) return null;
    if (!currentFocus || !container.contains(currentFocus)) {
      setFocus(nodes[0]);
      return nodes[0];
    }
    var cur = centerOf(currentFocus);
    var best = null;
    var bestScore = Infinity;
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (n === currentFocus) continue;
      var c = centerOf(n);
      var dx = c.x - cur.x;
      var dy = c.y - cur.y;
      var primary = 0, secondary = 0;
      if (dir === 'left') { if (dx >= -8) continue; primary = -dx; secondary = Math.abs(dy); }
      else if (dir === 'right') { if (dx <= 8) continue; primary = dx; secondary = Math.abs(dy); }
      else if (dir === 'up') { if (dy >= -8) continue; primary = -dy; secondary = Math.abs(dx); }
      else if (dir === 'down') { if (dy <= 8) continue; primary = dy; secondary = Math.abs(dx); }
      var score = primary + secondary * 2.8;
      if (score < bestScore) { bestScore = score; best = n; }
    }
    if (best) setFocus(best);
    return best;
  }

  function onKeyDown(e) {
    var K = CS.env.KEYS;
    var code = e.keyCode || e.which;

    /* Allow typing inside a focused text input except nav exit / submit */
    var inInput = document.activeElement && document.activeElement.tagName === 'INPUT';
    if (inInput) {
      if (code === K.ENTER) {
        if (activeZone === 'overlay' && overlayHandler) overlayHandler(code, currentFocus, e);
        else if (contentHandler) contentHandler(code, currentFocus, e);
        return;
      }
      if (code === K.UP || code === K.DOWN || code === K.RETURN || code === K.ESC) {
        try { document.activeElement.blur(); } catch (err) { /* ignore */ }
        e.preventDefault();
      } else {
        return;
      }
    }

    var isNav = code === K.LEFT || code === K.RIGHT || code === K.UP || code === K.DOWN ||
      code === K.ENTER || code === K.RETURN || code === K.ESC || code === K.BACK_WEB ||
      code === K.PLAY || code === K.PAUSE || code === K.PLAY_PAUSE || code === K.STOP ||
      code === K.RW || code === K.FF || code === K.NEXT || code === K.PREV ||
      code === K.RED || code === K.GREEN || code === K.YELLOW || code === K.BLUE ||
      code === K.INFO || code === K.CAPTION;

    if (isNav && e.preventDefault) e.preventDefault();

    if (code === K.EXIT) {
      CS.env.exitApp();
      return;
    }

    if (activeZone === 'overlay' && overlayHandler) {
      overlayHandler(code, currentFocus, e);
      return;
    }
    if (activeZone === 'sidebar' && sidebarHandler) {
      sidebarHandler(code, currentFocus, e);
      return;
    }
    if (contentHandler) {
      contentHandler(code, currentFocus, e);
    }
  }

  function init() {
    document.addEventListener('keydown', onKeyDown, false);
  }

  CS.router = {
    init: init,
    setFocus: setFocus,
    clearFocus: clearFocus,
    getFocus: function () { return currentFocus; },
    getZone: function () { return activeZone; },
    setZone: function (z) { activeZone = z; },
    setContentHandler: function (fn) { contentHandler = fn; },
    setOverlayHandler: function (fn) { overlayHandler = fn; },
    setSidebarHandler: function (fn) { sidebarHandler = fn; },
    getLastContentFocus: function () { return lastContentFocus; },
    moveInList: moveInList,
    moveSpatial: moveSpatial
  };
})(typeof window !== 'undefined' ? window : globalThis);
