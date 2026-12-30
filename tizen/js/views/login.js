/* clouDStremio Tizen — Sign-In Screen (QR Link + Email/Password + Guest Mode) */
(function (root) {
  'use strict';
  var CS = root.CS = root.CS || {};

  var pollTimer = null;
  var renewTimer = null;
  var destroyed = false;

  function stopTimers() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    if (renewTimer) { clearTimeout(renewTimer); renewTimer = null; }
  }

  function finishWithAuth(authKey) {
    stopTimers();
    CS.env.toast('Signing in…', 2000);
    CS.stremio.getUser(authKey).then(function (user) {
      CS.store.setAuth(authKey, user);
      return Promise.all([
        CS.stremio.syncAddons(authKey).then(function (addons) {
          if (addons && addons.length) CS.store.get().addons = addons;
        }).catch(function () { /* keep default */ }),
        CS.stremio.pullLibrary(authKey).then(function (lib) {
          CS.store.get().library = lib || [];
        }).catch(function () { /* keep local */ })
      ]);
    }).then(function () {
      CS.store.save();
      CS.env.toast('Welcome to clouDStremio!', 2600);
      CS.app.onSignedIn();
    }).catch(function (err) {
      CS.env.toast(err.message || 'Sign-in failed', 3400);
    });
  }

  function mount(container) {
    destroyed = false;
    stopTimers();
    CS.app.setChrome(false);

    container.innerHTML =
      '<div class="screen login-screen">' +
        '<div class="login-shell">' +
          '<div class="login-qr-pane">' +
            '<div class="login-brand-row"><img src="icon.png" alt=""><span>clouDStremio</span></div>' +
            '<div style="font-size:21px;color:var(--text-dim);">Scan to link your Stremio account</div>' +
            '<div class="qr-frame" id="qr-box"><div class="loading-dot"></div></div>' +
            '<div class="login-code" id="qr-code">----</div>' +
            '<div style="font-size:17px;color:var(--text-dim);" id="qr-status">Generating link code…</div>' +
            '<button class="btn btn-sm btn-ghost focusable" id="qr-refresh" style="margin-top:20px;">New QR Code</button>' +
          '</div>' +
          '<div class="login-form-pane">' +
            '<div class="login-form-title">Sign in with Stremio</div>' +
            '<div class="login-form-desc">Sync your addons, library, and Continue Watching across all devices.</div>' +
            '<div class="field-group">' +
              '<label class="field-label" for="login-email">Email</label>' +
              '<input id="login-email" class="tv-input focusable" type="email" placeholder="you@example.com" autocomplete="off">' +
            '</div>' +
            '<div class="field-group">' +
              '<label class="field-label" for="login-pass">Password</label>' +
              '<input id="login-pass" class="tv-input focusable" type="password" placeholder="••••••••" autocomplete="off">' +
            '</div>' +
            '<div class="login-actions">' +
              '<button class="btn btn-primary focusable" id="login-submit">Sign In</button>' +
            '</div>' +
            '<div class="login-error" id="login-err"></div>' +
            '<div class="login-divider"><span>or</span></div>' +
            '<div class="login-actions" style="margin-top:0;">' +
              '<button class="btn btn-ghost focusable" id="login-guest">Continue as Guest (Addons Only)</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    var qrBox = container.querySelector('#qr-box');
    var qrCodeEl = container.querySelector('#qr-code');
    var qrStatus = container.querySelector('#qr-status');
    var qrRefresh = container.querySelector('#qr-refresh');
    var emailEl = container.querySelector('#login-email');
    var passEl = container.querySelector('#login-pass');
    var submitBtn = container.querySelector('#login-submit');
    var guestBtn = container.querySelector('#login-guest');
    var errEl = container.querySelector('#login-err');

    var focusables = [emailEl, passEl, submitBtn, guestBtn, qrRefresh];
    var fIdx = 2;

    function startQr() {
      stopTimers();
      qrStatus.textContent = 'Requesting link code…';
      qrCodeEl.textContent = '----';
      qrBox.innerHTML = '<div class="loading-dot"></div>';
      CS.stremio.createLinkCode().then(function (res) {
        if (destroyed) return;
        qrCodeEl.textContent = res.code;
        qrBox.innerHTML = CS.qr.toSvg(res.link, 3);
        qrStatus.textContent = 'Open link.stremio.com and enter code';
        pollTimer = setInterval(function () {
          if (destroyed) { stopTimers(); return; }
          CS.stremio.pollLinkCode(res.code).then(function (p) {
            if (destroyed) return;
            if (p.ready && p.authKey) {
              qrStatus.textContent = 'Approved! Signing in…';
              finishWithAuth(p.authKey);
            } else if (p.expired) {
              startQr();
            }
          });
        }, 2500);
        /* Renew every 4 minutes per Stremio link API behavior */
        renewTimer = setTimeout(function () {
          if (!destroyed) startQr();
        }, 240000);
      }).catch(function () {
        if (destroyed) return;
        qrStatus.textContent = 'Could not reach link.stremio.com';
        qrBox.innerHTML = '<div style="color:#111;font-size:18px;font-weight:700;padding:18px;">Offline</div>';
      });
    }

    function doSubmit() {
      var email = (emailEl.value || '').trim();
      var pass = passEl.value || '';
      if (!email || !pass) {
        errEl.textContent = 'Please enter both email and password.';
        return;
      }
      errEl.textContent = '';
      submitBtn.textContent = 'Signing in…';
      CS.stremio.login(email, pass).then(function (res) {
        finishWithAuth(res.authKey);
      }).catch(function (err) {
        submitBtn.textContent = 'Sign In';
        errEl.textContent = err.message || 'Invalid email or password.';
      });
    }

    function doGuest() {
      stopTimers();
      CS.store.enterGuest();
      CS.app.onSignedIn();
    }

    submitBtn.addEventListener('click', doSubmit);
    guestBtn.addEventListener('click', doGuest);
    qrRefresh.addEventListener('click', startQr);

    CS.router.setZone('content');
    CS.router.setFocus(focusables[fIdx]);
    CS.router.setContentHandler(function (code) {
      var K = CS.env.KEYS;
      if (code === K.DOWN) {
        if (fIdx === 0) fIdx = 1;
        else if (fIdx === 1) fIdx = 2;
        else if (fIdx === 2) fIdx = 3;
        CS.router.setFocus(focusables[fIdx]);
      } else if (code === K.UP) {
        if (fIdx === 3) fIdx = 2;
        else if (fIdx === 2) fIdx = 1;
        else if (fIdx === 1) fIdx = 0;
        CS.router.setFocus(focusables[fIdx]);
      } else if (code === K.LEFT) {
        fIdx = 4;
        CS.router.setFocus(focusables[fIdx]);
      } else if (code === K.RIGHT) {
        if (fIdx === 4) fIdx = 2;
        CS.router.setFocus(focusables[fIdx]);
      } else if (code === K.ENTER) {
        var el = focusables[fIdx];
        if (el.tagName === 'INPUT') {
          el.focus();
        } else {
          el.click();
        }
      } else if (code === K.RETURN || code === K.ESC || code === K.BACK_WEB) {
        if (CS.store.get().authKey || CS.store.get().guestMode) {
          stopTimers();
          CS.app.go('settings');
        } else {
          CS.env.exitApp();
        }
      }
    });

    startQr();
  }

  function unmount() {
    destroyed = true;
    stopTimers();
  }

  CS.views = CS.views || {};
  CS.views.login = { mount: mount, unmount: unmount };
})(typeof window !== 'undefined' ? window : globalThis);
