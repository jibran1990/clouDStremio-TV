/* clouDStremio Tizen — Environment, Icons, Remote Keys & UI Utilities */
(function (root) {
  'use strict';
  var CS = root.CS = root.CS || {};

  var isTizen = (typeof root.tizen !== 'undefined') ||
    (typeof navigator !== 'undefined' && /Tizen/i.test(navigator.userAgent || ''));

  var hasAvplay = isTizen && typeof root.webapis !== 'undefined' &&
    root.webapis && typeof root.webapis.avplay !== 'undefined';

  var KEYS = {
    LEFT: 37,
    UP: 38,
    RIGHT: 39,
    DOWN: 40,
    ENTER: 13,
    BACK_WEB: 8,
    ESC: 27,
    RETURN: 10009,
    EXIT: 10182,
    PLAY: 415,
    PAUSE: 19,
    PLAY_PAUSE: 10252,
    STOP: 413,
    RW: 412,
    FF: 417,
    NEXT: 10233,
    PREV: 10232,
    RED: 403,
    GREEN: 404,
    YELLOW: 405,
    BLUE: 406,
    CH_UP: 427,
    CH_DOWN: 428,
    INFO: 457,
    CAPTION: 10221
  };

  var REGISTER_KEYS = [
    'MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop',
    'MediaFastForward', 'MediaRewind', 'MediaTrackNext', 'MediaTrackPrevious',
    'ColorF0Red', 'ColorF1Green', 'ColorF2Yellow', 'ColorF3Blue',
    'ChannelUp', 'ChannelDown', 'Info', 'Caption'
  ];

  var ICONS = {
    home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5"/></svg>',
    discover: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polygon points="16.2 7.8 14.1 14.1 7.8 16.2 9.9 9.9 16.2 7.8"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7.5"/><line x1="20" y1="20" x2="16.4" y2="16.4"/></svg>',
    library: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v14.5l-8-4-8 4z"/></svg>',
    cloudstream: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"/></svg>',
    settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>',
    pause: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4.5" height="16" rx="1"/><rect x="13.5" y="4" width="4.5" height="16" rx="1"/></svg>',
    stop: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>',
    rw: '<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="11 19 2 12 11 5 11 19"/><polygon points="22 19 13 12 22 5 22 19"/></svg>',
    ff: '<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="13 19 22 12 13 5 13 19"/><polygon points="2 19 11 12 2 5 2 19"/></svg>',
    next: '<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="5 4 15 12 5 20 5 4"/><rect x="17" y="4" width="3" height="16" rx="1"/></svg>',
    list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><circle cx="4" cy="6" r="1.2" fill="currentColor"/><circle cx="4" cy="12" r="1.2" fill="currentColor"/><circle cx="4" cy="18" r="1.2" fill="currentColor"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
    subs: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="16" rx="2"/><line x1="6" y1="11" x2="10" y2="11"/><line x1="12" y1="11" x2="18" y2="11"/><line x1="6" y1="15" x2="14" y2="15"/><line x1="16" y1="15" x2="18" y2="15"/></svg>',
    audio: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.8 5.2a9 9 0 0 1 0 13.6"/></svg>',
    info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><line x1="12" y1="16" x2="12" y2="12"/><circle cx="12" cy="8" r="0.8" fill="currentColor"/></svg>'
  };

  function registerKeys() {
    if (!isTizen || !root.tizen || !root.tizen.tvinputdevice) return;
    var dev = root.tizen.tvinputdevice;
    for (var i = 0; i < REGISTER_KEYS.length; i++) {
      try { dev.registerKey(REGISTER_KEYS[i]); } catch (e) { /* unsupported key */ }
    }
  }

  function exitApp() {
    try {
      if (root.tizen && root.tizen.application) {
        root.tizen.application.getCurrentApplication().exit();
        return;
      }
    } catch (e) { /* ignore */ }
    try { root.close(); } catch (e2) { /* ignore */ }
  }

  function getDeviceInfo() {
    var info = {
      platform: isTizen ? 'Samsung Tizen TV' : 'Web Preview',
      avplay: !!(root.webapis && root.webapis.avplay),
      model: 'Unknown',
      firmware: 'Unknown',
      tizenVersion: 'Unknown',
      uhd: false,
      hdr: false
    };
    try {
      if (root.webapis && root.webapis.productinfo) {
        var pi = root.webapis.productinfo;
        if (pi.getRealModel) info.model = pi.getRealModel();
        else if (pi.getModel) info.model = pi.getModel();
        if (pi.getFirmware) info.firmware = pi.getFirmware();
        if (pi.getVersion) info.tizenVersion = pi.getVersion();
        if (pi.isUdPanelSupported) info.uhd = !!pi.isUdPanelSupported();
        if (pi.isHdrPanelSupported) info.hdr = !!pi.isHdrPanelSupported();
      }
    } catch (e) { /* ignore */ }
    try {
      if (root.tizen && root.tizen.systeminfo) {
        info.tizenVersion = root.tizen.systeminfo.getCapability('http://tizen.org/feature/platform.version') || info.tizenVersion;
      }
    } catch (e2) { /* ignore */ }
    return info;
  }

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatTime(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    var h = Math.floor(sec / 3600);
    var m = Math.floor((sec % 3600) / 60);
    var s = sec % 60;
    var mm = m < 10 ? '0' + m : '' + m;
    var ss = s < 10 ? '0' + s : '' + s;
    return h > 0 ? (h + ':' + mm + ':' + ss) : (m + ':' + ss);
  }

  function formatClock(date, use24h) {
    var d = date || new Date();
    var h = d.getHours();
    var m = d.getMinutes();
    var mm = m < 10 ? '0' + m : '' + m;
    if (use24h) return (h < 10 ? '0' + h : '' + h) + ':' + mm;
    var suf = h >= 12 ? 'PM' : 'AM';
    var h12 = h % 12 || 12;
    return h12 + ':' + mm + ' ' + suf;
  }

  var toastTimer = null;
  function toast(msg, ms) {
    var el = document.getElementById('toast');
    if (!el) return;
    el.textContent = String(msg || '');
    el.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.classList.add('hidden');
    }, ms || 2800);
  }

  function scaleStage() {
    var stage = document.getElementById('stage');
    if (!stage) return;
    var vw = root.innerWidth || 1920;
    var vh = root.innerHeight || 1080;
    var screenH = (root.screen && root.screen.height) ? root.screen.height : 1080;
    /* Tizen's virtual keyboard shrinks innerHeight; keep the stage at full TV scale instead of
       squashing the whole app into the remaining strip above the keyboard */
    var kbOpen = vh < screenH * 0.75;
    var scale = kbOpen ? (vw / 1920) : Math.min(vw / 1920, vh / 1080);
    var tx = kbOpen ? 0 : Math.round((vw - 1920 * scale) / 2);
    var ty = kbOpen ? 0 : Math.round((vh - 1080 * scale) / 2);
    stage.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + scale + ')';
    if (typeof document !== 'undefined' && document.body) {
      document.body.classList.toggle('keyboard-open', kbOpen);
    }
  }

  function el(tag, cls, html) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (html != null) node.innerHTML = html;
    return node;
  }

  CS.env = {
    VERSION: '1.2.7',
    APP_ID: 'CLDSTREMIO.clouDStremio',
    isTizen: isTizen,
    hasAvplay: function () { return !!(root.webapis && root.webapis.avplay); },
    KEYS: KEYS,
    ICONS: ICONS,
    registerKeys: registerKeys,
    exitApp: exitApp,
    getDeviceInfo: getDeviceInfo,
    esc: esc,
    formatTime: formatTime,
    formatClock: formatClock,
    toast: toast,
    scaleStage: scaleStage,
    el: el
  };
})(typeof window !== 'undefined' ? window : globalThis);
