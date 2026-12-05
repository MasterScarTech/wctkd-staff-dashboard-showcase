/*
 * Sign-in and start-up. Supabase email + password auth (PKCE flow); there is NO public sign-up screen.
 * The owner invites people (Users screen). Invite and password-reset emails link back here with
 *     #token_hash=...&type=invite|recovery
 * in the URL FRAGMENT (never sent to any server or log). The app trades it for a session with
 * auth.verifyOtp() and asks for a password. Unlike a PKCE ?code= link this works on any device (not
 * only the browser that asked), and an email scanner that "clicks" the link can't use it up.
 *
 * Hardening (Oct 2026):
 *   - Owner / head instructor: optional authenticator-app 2-step login (Supabase MFA, TOTP), asked
 *     for after the password once enrolled. The database can REQUIRE it (public.wct_security).
 *   - Owner / head instructor / administrator: after 12 hours without activity (IDLE_SIGNOUT_MINUTES, never less
 *     than 12 h) the screen LOCKS and asks for the password only. The Supabase session (including aal2 / 2-step)
 *     stays; idle never signs them out. Staff have no idle lock: their sign-in lasts until sign-out, a password
 *     change, or the 30-day session limit. A full sign-out or the 30-day limit still requires 2-step on the next
 *     sign-in.
 *   - Nothing signs out on tab/app close: the session is kept in localStorage (supabase-js persistSession) and
 *     refreshed with the refresh token, so it survives a relaunch of the home-screen app. The service worker
 *     never touches supabase.co or any request with an Authorization header, so tokens are never cached.
 *   - Every sign-out wipes the cached dataset from this browser.
 *   - Change password asks for the current password (and the 2-step code, if on) first.
 *   - Optional Cloudflare Turnstile CAPTCHA on sign-in / reset (config TURNSTILE_SITE_KEY; off if empty).
 *
 * Start-up: config check -> load supabase-js (self-hosted, pinned, SRI) -> link in URL? -> session?
 *   -> 2-step code? -> profile -> CloudAdapter fetches everything -> Store.init -> App.boot.
 */
(function (global) {
  'use strict';
  const U = global.U, UI = global.UI, App = global.App;
  const esc = U.esc, icon = UI.icon;

  // Self-hosted (no third-party script host in the CSP). Pinned exactly. To upgrade: save the new
  // dist/umd/supabase.js as js/vendor/supabase-js-<version>.umd.js, update src, and recompute with
  //   openssl dgst -sha384 -binary site/js/vendor/<file> | openssl base64 -A
  const SUPABASE_JS = {
    src: 'js/vendor/supabase-js-2.117.2.umd.js',
    integrity: 'sha384-Rj26LVGvoeRVR6+mwQmFfcR3QOBEwT+ZmuCWpuiqeTzJpCs0ER4ITAWGb4Hiy3Ok',
  };
  const TURNSTILE_JS = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  const ROLE_LABEL = { owner: 'Owner', head_instructor: 'Head instructor', administrator: 'Administrator', staff: 'Staff', disabled: 'No access' };
  // Accounts that see other people's data: 2-step login (when enforced), idle sign-out, 2-step menu.
  const ADMIN = ['owner', 'head_instructor', 'administrator'];
  const NEED_PW = 'wct-need-password';
  const MFA_FLAG = 'wct-mfa-now-required';   // set when an open tab hits the 2-step switch; explains the code screen
  const mfaNowRequired = () => { let f = null; try { f = sessionStorage.getItem(MFA_FLAG); sessionStorage.removeItem(MFA_FLAG); } catch (e) { f = null; } return !!f; };
  const PW_RULE = 'At least 10 characters, with letters and numbers.';

  const Auth = global.Auth = { client: null, session: null, profile: null, adapter: null, mock: false, cfg: {}, started: false, security: null, ROLE_LABEL, SUPABASE_JS };

  function loadScript(src, integrity) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src; if (integrity) { s.integrity = integrity; s.crossOrigin = 'anonymous'; }
      s.onload = resolve; s.onerror = () => reject(new Error('Could not load ' + src));
      document.head.appendChild(s);
    });
  }
  const isNetErr = e => !e || !e.status || /fetch|network|Load failed|timed? ?out/i.test(String(e.message || e));
  Auth.redirectUrl = () => location.origin + location.pathname.replace(/index\.html$/, '');
  const isAdmin = p => !!p && ADMIN.includes(p.role);
  function pwProblem(p) {
    if (p.length < 10) return 'Use at least 10 characters.';
    if (!/[A-Za-z]/.test(p) || !/[0-9]/.test(p)) return 'Use both letters and numbers.';
    return '';
  }
  function pwServerError(e) {
    const m = String((e && e.message) || '');
    if (/same|different from the old/i.test(m)) return 'The new password must be different from the current one.';
    if (/at least|characters|weak|contain/i.test(m)) return 'The server wants a stronger password. ' + PW_RULE;
    if (/reauthenticat|current password/i.test(m)) return 'Please sign in again, then change your password.';
    return m || 'The password could not be changed.';
  }

  /* ---------- CAPTCHA (Cloudflare Turnstile), only when TURNSTILE_SITE_KEY is set ---------- */
  // Test mode (?mock=1 on this computer) ignores the real key (it only works on the live domains);
  // Cloudflare's public test keys (1x0000..., 2x0000..., 3x0000...) still work there for testing the widget.
  const captchaOn = () => !!Auth.cfg.TURNSTILE_SITE_KEY && (!Auth.mock || /^[123]x0{10}/.test(Auth.cfg.TURNSTILE_SITE_KEY));
  async function captcha(box) {
    if (!captchaOn() || !box) return null;
    const h = { value: '', id: null };
    try {
      if (!global.turnstile) await loadScript(TURNSTILE_JS);
      for (let i = 0; i < 50 && !global.turnstile; i++) await new Promise(r => setTimeout(r, 100));
      h.id = global.turnstile.render(box, { sitekey: Auth.cfg.TURNSTILE_SITE_KEY, theme: 'light', size: 'flexible',
        callback: t => { h.value = t; }, 'expired-callback': () => { h.value = ''; }, 'error-callback': () => { h.value = ''; } });
    } catch (e) { box.innerHTML = msg('The "I am human" check couldn\'t load. Check the internet connection and reload.'); }
    return { token: () => h.value, reset: () => { h.value = ''; try { global.turnstile.reset(h.id); } catch (e) { /* ignore */ } } };
  }
  const captchaBox = id => (captchaOn() ? '<div class="captcha-box" id="' + id + '"></div>' : '');
  const captchaMissing = 'Complete the “I am human” check first.';
  const captchaFailed = e => /captcha/i.test(String((e && e.message) || ''));

  /* ---------- screens ---------- */
  function shell(inner, opts) {
    document.body.classList.add('auth-mode');
    const v = document.getElementById('view');
    v.dataset.view = 'auth';
    v.innerHTML = '<div class="auth-wrap"><div class="auth-card' + (opts && opts.wide ? ' wide' : '') + '">' +
      '<div class="auth-brand"><img src="assets/logo.png" alt="" width="60" height="62"><div><b>World Class Staff</b><small>Inverness · Hoover</small></div></div>' +
      inner + '</div><p class="auth-foot">World Class Tae Kwon Do · Staff dashboard' + (Auth.mock ? ' · <b>TEST MODE (mock data)</b>' : '') + '</p></div>';
    const f = v.querySelector('[autofocus]'); if (f) setTimeout(() => f.focus(), 0);
    return v;
  }
  const msg = (text, kind) => text ? '<div class="auth-msg ' + (kind || 'err') + '" role="' + (kind === 'ok' || kind === 'info' ? 'status' : 'alert') + '">' + icon(kind === 'ok' ? 'check' : kind === 'info' ? 'info' : 'alert') + '<span>' + text + '</span></div>' : '';
  function loading(text) { shell('<div class="auth-loading" role="status"><span class="spinner" aria-hidden="true"></span>' + esc(text || 'Connecting…') + '</div>'); }

  function notConfigured() {
    shell('<h1>Almost ready</h1><p class="auth-lead">This copy of the dashboard isn\'t connected to a database yet.</p>' +
      msg('Fill in <code>SUPABASE_URL</code> and <code>SUPABASE_ANON_KEY</code> in <code>js/config.js</code> (see DEPLOY.md), then reload.', 'info'));
  }
  function loadError(text) {
    const v = shell('<h1>Can\'t connect</h1>' + msg(esc(text || 'The dashboard couldn\'t reach the server. Check the internet connection.')) +
      '<button class="btn primary block" id="auth-retry">' + icon('restore') + 'Try again</button>');
    v.querySelector('#auth-retry').addEventListener('click', () => location.reload());
  }

  function login(errText, okText, keepEmail, infoText) {
    const v = shell('<h1>Sign in</h1><p class="auth-lead">Use the email and password from your invite.</p>' + msg(infoText, 'info') + msg(errText) + msg(okText, 'ok') +
      '<form id="login-form" novalidate>' +
      '<label class="field"><span>Email</span><input id="login-email" type="email" autocomplete="username" inputmode="email" required autofocus></label>' +
      '<label class="field"><span>Password</span><input id="login-password" type="password" autocomplete="current-password" required></label>' +
      captchaBox('login-captcha') +
      '<button class="btn primary block" id="login-submit" type="submit">Sign in</button></form>' +
      '<div class="auth-links"><button class="link-btn" id="forgot-link" type="button">Forgot password?</button></div>' +
      '<p class="auth-note">No account? Accounts are invite-only. Ask Owner.</p>');
    const form = v.querySelector('#login-form'), btn = v.querySelector('#login-submit');
    let cap = null; captcha(v.querySelector('#login-captcha')).then(c => { cap = c; });
    if (keepEmail) { v.querySelector('#login-email').value = keepEmail; setTimeout(() => v.querySelector('#login-password').focus(), 0); }   // after a failed attempt: keep the email, retype only the password
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const email = v.querySelector('#login-email').value.trim(), password = v.querySelector('#login-password').value;
      if (!email || !password) { (email ? v.querySelector('#login-password') : v.querySelector('#login-email')).classList.add('invalid'); return; }
      if (captchaOn() && !(cap && cap.token())) return login(esc(captchaMissing), null, email);
      btn.disabled = true; btn.textContent = 'Signing in…';
      const { data, error } = await Auth.client.auth.signInWithPassword({ email, password, options: cap ? { captchaToken: cap.token() } : undefined });
      if (error) {
        const t = captchaFailed(error) ? 'The “I am human” check expired. Please try again.'
          : isNetErr(error) && !/credentials/i.test(error.message) ? 'Can\'t reach the server. Check the internet connection and try again.'
            : /confirm/i.test(error.message) ? 'This email hasn\'t been confirmed yet. Open the invite email first.'
              : 'That email and password don\'t match.';
        return login(esc(t), null, email);
      }
      Auth.session = data.session; markActive(true);
      afterSignIn(data.session, { fresh: true, weak: !!data.weakPassword });
    });
    v.querySelector('#forgot-link').addEventListener('click', () => forgot(v.querySelector('#login-email').value.trim()));
  }

  function forgot(prefill) {
    const v = shell('<h1>Reset password</h1><p class="auth-lead">We\'ll email you a link to choose a new password. It works for 1 hour.</p>' +
      '<form id="forgot-form" novalidate><label class="field"><span>Email</span><input id="forgot-email" type="email" autocomplete="username" value="' + esc(prefill || '') + '" required autofocus></label>' +
      captchaBox('forgot-captcha') +
      '<div id="forgot-msg"></div><button class="btn primary block" id="forgot-submit" type="submit">Send reset link</button></form>' +
      '<div class="auth-links"><button class="link-btn" id="back-login" type="button">' + icon('chevL') + 'Back to sign in</button></div>');
    let cap = null; captcha(v.querySelector('#forgot-captcha')).then(c => { cap = c; });
    v.querySelector('#back-login').addEventListener('click', () => login());
    v.querySelector('#forgot-form').addEventListener('submit', async e => {
      e.preventDefault();
      const email = v.querySelector('#forgot-email').value.trim(); if (!email) return;
      if (captchaOn() && !(cap && cap.token())) { v.querySelector('#forgot-msg').innerHTML = msg(esc(captchaMissing)); return; }
      const { error } = await Auth.client.auth.resetPasswordForEmail(email, { redirectTo: Auth.redirectUrl(), captchaToken: cap ? cap.token() : undefined });
      if (cap) cap.reset();
      if (error && captchaFailed(error)) { v.querySelector('#forgot-msg').innerHTML = msg(esc('The “I am human” check expired. Please try again.')); return; }
      if (error && isNetErr(error)) return login(esc('Can\'t reach the server. Try again when you\'re online.'));
      login(null, 'If that email has an account, a reset link is on its way. Check your inbox (and spam). The link works for 1 hour.');
    });
  }

  function setPassword(kind) {
    const v = shell('<h1>' + (kind === 'invite' ? 'Welcome! Choose a password' : 'Choose a new password') + '</h1>' +
      '<p class="auth-lead">Signed in as <b>' + esc(Auth.session.user.email) + '</b>. ' + PW_RULE + '</p>' +
      '<form id="pw-form" novalidate><label class="field"><span>New password</span><input id="pw-new" type="password" autocomplete="new-password" minlength="10" required autofocus></label>' +
      '<label class="field"><span>Type it again</span><input id="pw-confirm" type="password" autocomplete="new-password" minlength="10" required></label>' +
      '<div id="pw-msg"></div><button class="btn primary block" id="pw-submit" type="submit">Save password</button></form>');
    v.querySelector('#pw-form').addEventListener('submit', async e => {
      e.preventDefault();
      const a = v.querySelector('#pw-new').value, b = v.querySelector('#pw-confirm').value;
      const out = v.querySelector('#pw-msg');
      const bad = pwProblem(a); if (bad) { out.innerHTML = msg(bad); return; }
      if (a !== b) { out.innerHTML = msg('The two passwords don\'t match.'); return; }
      const { error } = await Auth.client.auth.updateUser({ password: a });
      if (error) { out.innerHTML = msg(esc(pwServerError(error))); return; }
      sessionStorage.removeItem(NEED_PW);
      markActive(true);
      afterSignIn(Auth.session, { fresh: true });
    });
  }

  function noAccess(profile) {
    const v = shell('<h1>No access yet</h1>' + msg('You\'re signed in as <b>' + esc(Auth.session.user.email) + '</b>, but this account hasn\'t been given access to the staff dashboard' +
      (profile && profile.role === 'staff' && !profile.staff_id ? ' (it isn\'t linked to a staff member)' : '') + '. Ask Owner to set it up, then sign in again.', 'info') +
      '<button class="btn ghost block" id="na-signout">' + icon('logout') + 'Sign out</button>');
    v.querySelector('#na-signout').addEventListener('click', () => Auth.signOut(true));
  }

  /* ---------- 2-step login (Supabase MFA, TOTP authenticator app) ---------- */
  async function verifiedTotp(client) {
    const { data, error } = await (client || Auth.client).auth.mfa.listFactors();
    if (error) throw error;
    return ((data && data.totp) || []).filter(f => f.status === 'verified')[0] || null;
  }
  const codeOf = el => String((el && el.value) || '').replace(/\D/g, '');
  const badCode = 'That code didn\'t work. Codes change every 30 seconds; make sure your phone sets its clock automatically.';

  function mfaChallenge(session, opts) {
    const now = mfaNowRequired();
    const v = shell('<h1>2-step login</h1>' + (now ? msg('2-step login is now required for owner and head-instructor accounts. Enter your code to continue; nothing you changed is lost.', 'info') : '') + '<p class="auth-lead">Enter the 6-digit code from your authenticator app for <b>' + esc(session.user.email) + '</b>.</p>' +
      '<form id="mfa-form" novalidate><label class="field"><span>6-digit code</span><input id="mfa-code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required autofocus></label>' +
      '<div id="mfa-msg"></div><button class="btn primary block" id="mfa-submit" type="submit">Verify</button></form>' +
      '<div class="auth-links"><button class="link-btn" id="mfa-out" type="button">' + icon('logout') + 'Sign out</button></div>' +
      '<p class="auth-note">Lost your phone? The owner can reset your 2-step login (see DEPLOY.md).</p>');
    v.querySelector('#mfa-out').addEventListener('click', () => Auth.signOut(true));
    v.querySelector('#mfa-form').addEventListener('submit', async e => {
      e.preventDefault();
      const out = v.querySelector('#mfa-msg'), inp = v.querySelector('#mfa-code'), btn = v.querySelector('#mfa-submit');
      const code = codeOf(inp); if (code.length !== 6) { out.innerHTML = msg('Enter the 6 digits.'); inp.classList.add('invalid'); return; }
      btn.disabled = true;
      try {
        const f = await verifiedTotp();
        if (f) {
          const { error } = await Auth.client.auth.mfa.challengeAndVerify({ factorId: f.id, code });
          if (error) { btn.disabled = false; inp.value = ''; out.innerHTML = msg(esc(isNetErr(error) ? 'Can\'t reach the server. Check the connection and try again.' : badCode)); return; }
        }
      } catch (x) { btn.disabled = false; out.innerHTML = msg(esc('Can\'t reach the server. Check the connection and try again.')); return; }
      const s = (await Auth.client.auth.getSession()).data.session || session;
      Auth.session = s; markActive(true);
      afterSignIn(s, Object.assign({}, opts, { fresh: true }));
    });
  }

  /** Enrollment UI rendered into `box` (a modal body or the sign-in card). Calls onDone() once verified. */
  async function mfaEnrollInto(box, onDone) {
    box.innerHTML = '<div class="auth-loading" role="status"><span class="spinner" aria-hidden="true"></span>Preparing…</div>';
    const mfa = Auth.client.auth.mfa;
    try {   // clear half-finished attempts (unverified factors) so a fresh QR code can be made
      const l = await mfa.listFactors();
      for (const f of ((l.data && l.data.all) || []).filter(x => x.factor_type === 'totp' && x.status !== 'verified')) await mfa.unenroll({ factorId: f.id });
    } catch (e) { /* ignore */ }
    const { data, error } = await mfa.enroll({ factorType: 'totp', friendlyName: 'Authenticator ' + new Date().toISOString().slice(0, 16).replace('T', ' '), issuer: 'World Class Staff' });
    if (error || !data || !data.totp) { box.innerHTML = msg(esc((error && error.message) || 'Couldn\'t start the setup. Try again.')); return; }
    box.innerHTML = '<ol class="mfa-steps"><li>On your phone, install an authenticator app (Google Authenticator, Microsoft Authenticator or 1Password).</li>' +
      '<li>In the app, add an account and scan this code:</li></ol>' +
      '<div class="mfa-qr"><img id="mfa-qr" alt="QR code to scan with your authenticator app" width="176" height="176"></div>' +
      '<p class="muted small center">Can\'t scan? Choose "enter a setup key" and type:<br><code class="mfa-secret" id="mfa-secret">' + esc(String(data.totp.secret).replace(/(.{4})/g, '$1 ').trim()) + '</code></p>' +
      '<label class="field"><span>3. Enter the 6-digit code the app shows</span><input id="mfa-enroll-code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6"></label>' +
      '<div id="mfa-enroll-msg"></div><button class="btn primary block" id="mfa-enroll-verify" type="button">Turn on 2-step login</button>';
    box.querySelector('#mfa-qr').src = data.totp.qr_code;   // data: SVG (CSP img-src allows data:)
    const btn = box.querySelector('#mfa-enroll-verify'), inp = box.querySelector('#mfa-enroll-code'), out = box.querySelector('#mfa-enroll-msg');
    setTimeout(() => inp.focus(), 0);
    const go = async () => {
      const code = codeOf(inp); if (code.length !== 6) { out.innerHTML = msg('Enter the 6 digits.'); inp.classList.add('invalid'); return; }
      btn.disabled = true;
      const r = await mfa.challengeAndVerify({ factorId: data.id, code });
      btn.disabled = false;
      if (r.error) { inp.value = ''; out.innerHTML = msg(esc(isNetErr(r.error) ? 'Can\'t reach the server. Try again.' : badCode)); return; }
      const s = (await Auth.client.auth.getSession()).data.session; if (s) Auth.session = s;
      markActive(true);
      onDone();
    };
    btn.addEventListener('click', go);
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
  }

  /** The database requires 2-step login for admins and this account hasn't set it up yet. */
  function mfaRequired(session, opts) {
    mfaNowRequired();   // (clears the flag; this screen already explains why)
    const v = shell('<h1>Set up 2-step login</h1>' + msg('2-step login is required for owner and head-instructor accounts. It takes about 2 minutes.', 'info') +
      '<div id="mfa-req-box"></div><div class="auth-links"><button class="link-btn" id="mfa-req-out" type="button">' + icon('logout') + 'Sign out</button></div>', { wide: true });
    v.querySelector('#mfa-req-out').addEventListener('click', () => Auth.signOut(true));
    mfaEnrollInto(v.querySelector('#mfa-req-box'), () => afterSignIn(Auth.session, Object.assign({}, opts, { fresh: true })));
  }

  /** Account menu / Settings: turn 2-step login on (or see that it's on / turn it off). */
  Auth.mfaSettings = async function () {
    let f = null;
    try { f = await verifiedTotp(); } catch (e) { UI.toast('Can\'t reach the server. Try again when you\'re online.'); return; }
    if (f) {
      const enforced = !!(Auth.security && Auth.security.mfa_enforced);
      UI.openModal({
        title: '2-step login', size: 'small',
        body: '<div class="auth-msg ok" role="status">' + icon('check') + '<span><b>On</b> for this account. You\'ll be asked for a code from your authenticator app each time you sign in.</span></div>' +
          '<p class="muted small">Added ' + esc(U.fmtDateShort ? U.fmtDateShort(String(f.created_at || '').slice(0, 10)) : String(f.created_at || '').slice(0, 10)) + '.' +
          (enforced ? ' The database requires 2-step login for your role, so if you turn it off you\'ll be asked to set it up again when you next sign in.' : '') + '</p><div id="mfa-off-msg"></div>',
        footer: '<button class="btn ghost" data-close>Close</button><button class="btn danger" id="mfa-off">Turn off</button>',
        onMount: m => m.querySelector('#mfa-off').addEventListener('click', async () => {
          const r = await Auth.client.auth.mfa.unenroll({ factorId: f.id });
          if (r.error) { m.querySelector('#mfa-off-msg').innerHTML = msg(esc(/aal2|AAL2/.test(r.error.message) ? 'Sign out and back in with your code, then try again.' : r.error.message)); return; }
          try { await Auth.client.auth.refreshSession(); } catch (e) { /* ignore */ }
          UI.closeModal(); UI.toast('2-step login turned off'); if (App.render) App.render();
        }),
      });
      return;
    }
    UI.openModal({
      title: 'Set up 2-step login', size: 'small',
      body: '<p class="muted small">After your password you\'ll also enter a 6-digit code from an app on your phone, so a stolen password alone can\'t get in.</p><div id="mfa-box"></div>',
      footer: '<button class="btn ghost" data-close>Cancel</button>',
      onMount: m => mfaEnrollInto(m.querySelector('#mfa-box'), () => { UI.closeModal(); UI.toast('2-step login is on'); if (App.render) App.render(); }),
    });
  };
  Auth.mfaEnabled = async function () { try { return !!(await verifiedTotp()); } catch (e) { return null; } };

  /* ---------- idle lock (owner / head instructor / administrator; never staff) ---------- */
  // After IDLE_SIGNOUT_MINUTES without activity the screen locks and asks for the password. The Supabase
  // session (access + refresh tokens, aal2) is kept. Unlock verifies the password on a throwaway client
  // (persistSession:false) so the aal2 session is never replaced; wrong password leaves the lock and session alone.
  const lastKey = uid => 'wct-last-active:' + uid;
  const lockKey = uid => 'wct-session-locked:' + uid;
  const ADMIN_IDLE_FLOOR = 720;   // minutes: admins are never idle-locked sooner than 12 hours (the owner, Oct 6 2026)
  /** Idle-lock minutes for a role; 0 = none (staff). Accepts the per-role map, or a single number (admin roles). */
  function idleMinutesFor(role) {
    if (!ADMIN.includes(role)) return 0;
    const c = Auth.cfg.IDLE_SIGNOUT_MINUTES;
    const v = Number(c && typeof c === 'object' ? c[role] : c) || ADMIN_IDLE_FLOOR;
    return Math.max(ADMIN_IDLE_FLOOR, v);
  }
  const idleMinutes = () => idleMinutesFor(Auth.profile && Auth.profile.role) || ADMIN_IDLE_FLOOR;
  const idleMs = () => (Auth.mock && global.__wctIdleMs) || idleMinutes() * 60000;   // __wctIdleMs: test mode only
  const idleLabel = m => (m % 60 === 0 ? (m / 60) + ' hour' + (m === 60 ? '' : 's') : m + ' minutes');
  Auth.idleMinutesFor = idleMinutesFor;
  Auth.idleText = role => { const m = idleMinutesFor(role); return m ? idleLabel(m) : ''; };
  Auth.locked = false;
  let lastMark = 0;
  function isLocked(uid) {
    if (!uid) return false;
    try { return localStorage.getItem(lockKey(uid)) === '1'; } catch (e) { return false; }
  }
  function setLocked(uid, on) {
    try { if (on) localStorage.setItem(lockKey(uid), '1'); else localStorage.removeItem(lockKey(uid)); } catch (e) { /* ignore */ }
    Auth.locked = !!on;
  }
  function markActive(force) {
    if (Auth.locked) return;   // locked time never counts as activity
    const uid = Auth.session && Auth.session.user && Auth.session.user.id; if (!uid) return;
    const now = Date.now(); if (!force && now - lastMark < Math.min(5000, idleMs() / 4)) return;
    lastMark = now; try { localStorage.setItem(lastKey(uid), String(now)); } catch (e) { /* ignore */ }
  }
  function idleExpired(uid) {
    let t = 0; try { t = Number(localStorage.getItem(lastKey(uid)) || 0); } catch (e) { t = 0; }
    return !!t && Date.now() - t > idleMs();
  }
  const ACTIVITY = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'mousemove', 'scroll'];
  function startIdleWatch() {
    stopIdleWatch();
    const on = () => markActive(false);
    const check = () => { if (Auth.started && Auth.session && !Auth.locked && idleExpired(Auth.session.user.id)) idleLock(); };
    ACTIVITY.forEach(e => global.addEventListener(e, on, { passive: true, capture: true }));
    document.addEventListener('visibilitychange', check); global.addEventListener('focus', check);
    Auth._idle = { on, check, timer: setInterval(check, Math.max(500, Math.min(30000, idleMs() / 4))) };
  }
  function stopIdleWatch() {
    const w = Auth._idle; if (!w) return;
    ACTIVITY.forEach(e => global.removeEventListener(e, w.on, { capture: true }));
    document.removeEventListener('visibilitychange', w.check); global.removeEventListener('focus', w.check);
    clearInterval(w.timer); Auth._idle = null;
  }
  /** Verify the signed-in user's password WITHOUT replacing the current (aal2) session.
   *  Uses a throwaway in-memory supabase client (same pattern as changePassword). Success = password OK;
   *  the throwaway session is discarded and never adopted. Wrong password / network leave Auth.client alone. */
  async function verifyPasswordKeepSession(password, captchaToken) {
    const email = Auth.session && Auth.session.user && Auth.session.user.email;
    if (!email) return { ok: false, error: { message: 'Not signed in.' } };
    const before = (await Auth.client.auth.getSession()).data.session;
    const rc = global.supabase.createClient(Auth.cfg.SUPABASE_URL || 'http://mock.invalid', Auth.cfg.SUPABASE_ANON_KEY || 'mock', {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'wct-unlock-' + Date.now() },
    });
    try {
      const si = await rc.auth.signInWithPassword({ email, password, options: captchaToken ? { captchaToken: captchaToken } : undefined });
      if (si.error) return { ok: false, error: si.error };
      try { await rc.auth.signOut({ scope: 'local' }); } catch (e) { /* ignore */ }
      const after = (await Auth.client.auth.getSession()).data.session;
      if (!after || !before || after.access_token !== before.access_token) {
        // Should never happen: the main client was not touched. If it somehow was, refuse to unlock.
        return { ok: false, error: { message: 'Session changed unexpectedly. Please sign out and back in.' } };
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e };
    }
  }
  function lockMarkup(info) {
    return '<h1>Enter your password</h1>' +
      (info ? msg(esc(info), 'info') : '') +
      '<p class="auth-lead">This device locked after ' + esc(idleLabel(idleMinutes())) + ' without activity. Your 2-step login is still on; just enter your password.</p>' +
      '<form id="lock-form" novalidate><label class="field"><span>Password</span><input id="lock-password" type="password" autocomplete="current-password" required autofocus></label>' +
      captchaBox('lock-captcha') + '<div id="lock-msg"></div>' +
      '<button class="btn primary block" id="lock-submit" type="submit">Unlock</button></form>' +
      '<div class="auth-links"><button class="link-btn" id="lock-out" type="button">' + icon('logout') + 'Sign out</button></div>';
  }
  function wireLockForm(root, onUnlocked) {
    let cap = null; captcha(root.querySelector('#lock-captcha')).then(c => { cap = c; });
    root.querySelector('#lock-out').addEventListener('click', () => Auth.signOut(true));
    root.querySelector('#lock-form').addEventListener('submit', async e => {
      e.preventDefault();
      const out = root.querySelector('#lock-msg'), inp = root.querySelector('#lock-password'), btn = root.querySelector('#lock-submit');
      const pw = inp.value; if (!pw) { out.innerHTML = msg('Enter your password.'); inp.classList.add('invalid'); return; }
      if (captchaOn() && !(cap && cap.token())) { out.innerHTML = msg(esc(captchaMissing)); return; }
      btn.disabled = true; btn.textContent = 'Checking…';
      const r = await verifyPasswordKeepSession(pw, cap ? cap.token() : undefined);
      if (cap) cap.reset();
      if (!r.ok) {
        btn.disabled = false; btn.textContent = 'Unlock'; inp.value = ''; inp.focus();
        const err = r.error;
        out.innerHTML = msg(esc(captchaFailed(err) ? 'The “I am human” check expired. Please try again.'
          : isNetErr(err) && !/credentials|password|invalid/i.test(String((err && err.message) || ''))
            ? 'Can\'t reach the server. Check the connection and try again.'
            : 'That password isn\'t right.'));
        return;
      }
      onUnlocked();
    });
  }
  /** Full-screen lock while the dashboard is already open (tokens and aal2 stay). */
  function showLockOverlay() {
    let el = document.getElementById('session-lock');
    if (!el) {
      el = document.createElement('div'); el.id = 'session-lock'; el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Session locked');
      document.body.appendChild(el);
    }
    document.body.classList.add('session-locked');
    el.innerHTML = '<div class="auth-wrap"><div class="auth-card">' +
      '<div class="auth-brand"><img src="assets/logo.png" alt="" width="60" height="62"><div><b>World Class Staff</b><small>Inverness · Hoover</small></div></div>' +
      lockMarkup('For security this screen locked after ' + idleLabel(idleMinutes()) + ' without activity.') +
      '</div></div>';
    wireLockForm(el, () => {
      const uid = Auth.session.user.id;
      setLocked(uid, false); markActive(true);
      el.remove(); document.body.classList.remove('session-locked');
      startIdleWatch();
    });
  }
  /** Lock screen before the dashboard boots (session restored after a long idle, or lock flag still set). */
  function showLockScreen(session, opts, profile) {
    Auth.session = session; Auth.profile = profile; Auth.locked = true;
    setLocked(session.user.id, true);
    stopIdleWatch();
    document.body.classList.add('session-locked');
    shell(lockMarkup('For security this device locked after ' + idleLabel(idleMinutes()) + ' without activity.'));
    wireLockForm(document.getElementById('view'), () => {
      setLocked(session.user.id, false); Auth.locked = false;
      document.body.classList.remove('session-locked');
      finishBoot(session, Object.assign({}, opts, { fresh: false }), profile);
    });
  }
  function idleLock() {
    if (Auth.locked || Auth._signingOut) return;
    const uid = Auth.session && Auth.session.user && Auth.session.user.id; if (!uid) return;
    setLocked(uid, true);
    stopIdleWatch();
    showLockOverlay();
  }
  Auth.idleLock = idleLock;
  Auth.verifyPasswordKeepSession = verifyPasswordKeepSession;   // tests

  /* ---------- flow ---------- */
  Auth.start = async function (o) {
    Auth.cfg = o.cfg || {}; Auth.mock = !!o.mock;
    const hp = new URLSearchParams(location.hash.replace(/^#\/?/, ''));
    const tokenHash = hp.get('token_hash'), type = hp.get('type'), hashErr = hp.get('error_description');
    const linkType = ['invite', 'recovery'].includes(type) ? type : null;
    // Never leave a one-time token in the address bar or history.
    if (/token_hash=|access_token=|type=|error_description=/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search + '#/today');
    if (!Auth.mock && (!Auth.cfg.SUPABASE_URL || !Auth.cfg.SUPABASE_ANON_KEY)) return notConfigured();
    loading('Connecting…');
    try {
      if (Auth.mock) { await loadScript('js/mock-seed.js'); await loadScript('js/mock-supabase.js'); }
      else if (!global.supabase || !global.supabase.createClient) await loadScript(SUPABASE_JS.src, SUPABASE_JS.integrity);
    } catch (e) { return loadError('Couldn\'t load the sign-in library. Check the internet connection.'); }
    Auth.client = global.supabase.createClient(Auth.cfg.SUPABASE_URL || 'http://mock.invalid', Auth.cfg.SUPABASE_ANON_KEY || 'mock', {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
    });
    Auth.client.auth.onAuthStateChange((ev, session) => {
      if (ev === 'PASSWORD_RECOVERY') { try { sessionStorage.setItem(NEED_PW, 'recovery'); } catch (e) { /* ignore */ } }
      if (session && ['TOKEN_REFRESHED', 'SIGNED_IN', 'MFA_CHALLENGE_VERIFIED', 'USER_UPDATED'].includes(ev)) Auth.session = session;
      if (ev === 'SIGNED_OUT' && Auth.started) {   // e.g. signed out in another tab
        Auth.started = false; stopIdleWatch();
        if (Auth.adapter) Auth.adapter.stop();
        WCTCloud.CloudAdapter.wipeLocal(Auth.session && Auth.session.user.id, true);
        location.hash = ''; location.reload();
      }
    });
    if (tokenHash && linkType) {
      loading(linkType === 'invite' ? 'Opening your invite…' : 'Opening your reset link…');
      let r; try { r = await Auth.client.auth.verifyOtp({ token_hash: tokenHash, type: linkType }); } catch (e) { r = { error: e }; }
      if (r.error || !r.data || !r.data.session) {
        return login(esc(r.error && isNetErr(r.error) && !r.error.status ? 'Can\'t reach the server. Check the connection, then open the link again.'
          : 'That link has expired or was already used. Ask for a new invite, or use “Forgot password?”.'));
      }
      try { sessionStorage.setItem(NEED_PW, linkType); } catch (e) { /* ignore */ }
      Auth.session = r.data.session; markActive(true);
      return afterSignIn(r.data.session, { fresh: true });
    }
    let session = null;
    try { session = (await Auth.client.auth.getSession()).data.session; } catch (e) { session = null; }
    if (hashErr && !session) return login(esc(/expired|invalid/i.test(hashErr) ? 'That link has expired or was already used. Ask for a new invite, or use “Forgot password?”.' : hashErr));
    if (!session) return login();
    return afterSignIn(session);
  };

  async function afterSignIn(session, opts) {
    opts = opts || {};
    Auth.session = session;
    let need = null; try { need = sessionStorage.getItem(NEED_PW); } catch (e) { need = null; }
    if (need) return setPassword(need);
    loading('Loading the dashboard…');
    // 2-step code, for accounts that turned it on (checked from the session; works offline).
    try {
      const { data: lvl } = await Auth.client.auth.mfa.getAuthenticatorAssuranceLevel();
      if (lvl && lvl.nextLevel === 'aal2' && lvl.currentLevel !== 'aal2') return mfaChallenge(session, opts);
    } catch (e) { /* the database still enforces it */ }
    const pkey = 'wct-cloud-profile:' + session.user.id;
    let profile = null;
    const r = await Auth.client.from('profiles').select('*').eq('id', session.user.id).maybeSingle();
    if (r.error) {
      if (WCTCloud.classify(r.error, r.status) === 'transient') { try { profile = JSON.parse(localStorage.getItem(pkey)); } catch (e) { profile = null; } }
      if (!profile) return loadError(WCTCloud.classify(r.error, r.status) === 'transient' ? null : r.error.message);
    } else { profile = r.data; try { localStorage.setItem(pkey, JSON.stringify(profile)); } catch (e) { /* ignore */ } }
    if (!profile || !['owner', 'head_instructor', 'administrator', 'staff'].includes(profile.role) || (profile.role === 'staff' && !profile.staff_id)) return noAccess(profile);
    if (isAdmin(profile)) {
      Auth.profile = profile;
      try {
        const s = await Auth.client.rpc('wct_security_status');
        if (!s.error && s.data) { Auth.security = s.data; if (s.data.mfa_enforced && s.data.aal !== 'aal2') return mfaRequired(session, opts); }
      } catch (e) { /* offline */ }
      // Restored after 12+ idle hours (or still marked locked): keep the aal2 session and ask for the password only.
      if (!opts.fresh && (isLocked(session.user.id) || idleExpired(session.user.id))) return showLockScreen(session, opts, profile);
    }
    return finishBoot(session, opts, profile);
  }

  async function finishBoot(session, opts, profile) {
    Auth.profile = profile;
    markActive(true);
    setLocked(session.user.id, false);
    const adapter = new WCTCloud.CloudAdapter(Auth.client, session.user, { role: profile.role });
    // 2-step login became required while this tab was open on a session without the code: keep queued changes,
    // drop the cached data, and reload. Sign-in then asks for the code (or the setup) before any data loads.
    adapter.onMfaNeeded = () => {
      stopIdleWatch(); Auth.started = false;
      WCTCloud.CloudAdapter.wipeLocal(session.user.id, true);
      try { sessionStorage.setItem(MFA_FLAG, '1'); } catch (e) { /* ignore */ }
      location.reload();
    };
    try { await adapter.start(); } catch (e) { return loadError(e.kind === 'permanent' ? 'The server refused to load data: ' + e.message : null); }
    Auth.adapter = adapter;
    if (profile.role === 'staff') { try { await adapter.fetchLeaderboard(U.todayYmd().slice(0, 7)); } catch (e) { /* offline: shown as unavailable */ } }
    document.body.classList.remove('auth-mode');
    document.body.classList.remove('session-locked');
    Auth.started = true; Auth.locked = false;
    App.boot({ adapter, profile, session, client: Auth.client, mock: Auth.mock });
    if (isAdmin(profile)) startIdleWatch();
    if (opts && opts.weak) setTimeout(() => UI.toast('Please choose a stronger password (account menu › Change password). ' + PW_RULE), 900);
  }

  Auth.signOut = async function (force) {
    const a = Auth.adapter;
    if (!force && a && a.outbox.size) {
      const ok = await UI.confirmDlg({ title: 'Sign out with unsaved changes?', danger: true, ok: 'Sign out anyway',
        message: a.outbox.size + ' change' + (a.outbox.size === 1 ? ' hasn\'t' : 's haven\'t') + ' reached the server yet. They stay on this device and upload the next time you sign in here, but no one else sees them until then.' });
      if (!ok) return;
    }
    stopIdleWatch();
    if (a) a.stop();
    const uid = Auth.session && Auth.session.user.id;
    WCTCloud.CloudAdapter.wipeLocal(uid, !!(a && a.outbox.size));   // cached dataset always goes
    try { localStorage.removeItem(lastKey(uid)); } catch (e) { /* ignore */ }
    try { if (uid) localStorage.removeItem(lockKey(uid)); } catch (e) { /* ignore */ }
    Auth.started = false; Auth.locked = false;
    document.body.classList.remove('session-locked');
    const lockEl = document.getElementById('session-lock'); if (lockEl) lockEl.remove();
    try { await Auth.client.auth.signOut({ scope: 'local' }); } catch (e) { /* ignore */ }
    history.replaceState(null, '', location.pathname + location.search);
    location.reload();
  };

  /** Account menu (top-right chip). */
  Auth.accountMenu = function () {
    const p = Auth.profile, a = Auth.adapter, st = a ? a.status : {};
    UI.openModal({
      title: esc(p.display_name || Auth.session.user.email), subtitle: esc(Auth.session.user.email) + ' · ' + esc(ROLE_LABEL[p.role] || p.role), size: 'small',
      body: '<div class="sheet-grid one">' +
        (p.role === 'owner' ? '<a class="sheet-btn" href="#/settings/users" data-close><span>' + icon('users') + 'Users &amp; invites</span></a>' : '') +
        '<button class="sheet-btn" id="acct-pw"><span>' + icon('edit') + 'Change password</span></button>' +
        (isAdmin(p) ? '<button class="sheet-btn" id="acct-mfa"><span>' + icon('check') + '2-step login</span></button>' : '') +
        '<button class="sheet-btn warn" id="acct-out"><span>' + icon('logout') + 'Sign out</span></button></div>' +
        '<p class="muted small acct-sync">' + (st.pending ? st.pending + ' change' + (st.pending === 1 ? '' : 's') + ' waiting to upload' : 'All changes saved to the cloud') +
        (st.realtime === 'on' ? ' · live updates on' : ' · refreshes when you come back to the tab') + (isAdmin(p) ? ' · locks after ' + idleLabel(idleMinutes()) + ' without activity (password to unlock)' : ' · stays signed in on this device') + (Auth.mock ? ' · TEST MODE' : '') + '</p>',
      onMount: m => {
        m.querySelector('#acct-out').addEventListener('click', () => { UI.closeModal(); Auth.signOut(); });
        m.querySelector('#acct-pw').addEventListener('click', () => { UI.closeModal(); Auth.changePassword(); });
        const mf = m.querySelector('#acct-mfa'); if (mf) mf.addEventListener('click', () => { UI.closeModal(); Auth.mfaSettings(); });
      },
    });
  };

  /**
   * Change password. Proves it's you first, WITHOUT touching the current session: a throwaway in-memory
   * client signs in with the current password (+ the 2-step code if on), changes the password on that
   * fresh session (which also satisfies Supabase "secure password change"), then signs itself out.
   */
  Auth.changePassword = async function () {
    let hasMfa = false; try { hasMfa = !!(await verifiedTotp()); } catch (e) { hasMfa = false; }
    let cap = null;
    UI.openModal({
      title: 'Change password', size: 'small',
      body: '<label class="field"><span>Current password</span><input id="cp-current" type="password" autocomplete="current-password" autofocus></label>' +
        (hasMfa ? '<label class="field"><span>6-digit code from your authenticator app</span><input id="cp-code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6"></label>' : '') +
        '<label class="field"><span>New password</span><input id="cp-new" type="password" autocomplete="new-password" minlength="10"></label>' +
        '<label class="field"><span>Type it again</span><input id="cp-confirm" type="password" autocomplete="new-password" minlength="10"></label>' +
        '<p class="muted small">' + PW_RULE + '</p>' + captchaBox('cp-captcha') + '<div id="cp-msg"></div>',
      footer: '<button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="cp-save">Save</button>',
      onMount: m => {
        captcha(m.querySelector('#cp-captcha')).then(c => { cap = c; });
        const out = m.querySelector('#cp-msg'), save = m.querySelector('#cp-save');
        const fail = t => { out.innerHTML = msg(esc(t)); save.disabled = false; save.textContent = 'Save'; };
        save.addEventListener('click', async () => {
          const cur = m.querySelector('#cp-current').value, a = m.querySelector('#cp-new').value, b = m.querySelector('#cp-confirm').value;
          const code = hasMfa ? codeOf(m.querySelector('#cp-code')) : '';
          if (!cur) return fail('Enter your current password.');
          const bad = pwProblem(a); if (bad) return fail(bad);
          if (a !== b) return fail('The two new passwords don\'t match.');
          if (a === cur) return fail('The new password must be different from the current one.');
          if (hasMfa && code.length !== 6) return fail('Enter the 6-digit code from your authenticator app.');
          if (captchaOn() && !(cap && cap.token())) return fail(captchaMissing);
          save.disabled = true; save.textContent = 'Checking…';
          let adopted = false;
          const rc = global.supabase.createClient(Auth.cfg.SUPABASE_URL || 'http://mock.invalid', Auth.cfg.SUPABASE_ANON_KEY || 'mock', {
            auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'wct-reauth-' + Date.now() },
          });
          try {
            const si = await rc.auth.signInWithPassword({ email: Auth.session.user.email, password: cur, options: cap ? { captchaToken: cap.token() } : undefined });
            if (cap) cap.reset();
            if (si.error) return fail(captchaFailed(si.error) ? 'The “I am human” check expired. Please try again.' : isNetErr(si.error) && !/credentials/i.test(si.error.message) ? 'Can\'t reach the server. Try again when you\'re online.' : 'Your current password isn\'t right.');
            if (hasMfa) {
              const f = await verifiedTotp(rc);
              const v = f ? await rc.auth.mfa.challengeAndVerify({ factorId: f.id, code }) : { error: null };
              if (v.error) return fail(badCode);
            }
            const up = await rc.auth.updateUser({ password: a, current_password: cur });
            if (up.error) return fail(pwServerError(up.error));
            // The server ends every OTHER session when a password changes, including this tab's old one,
            // so this tab switches to the freshly verified session (other devices must sign in again).
            const ns = (await rc.auth.getSession()).data.session;
            const sw = ns ? await Auth.client.auth.setSession({ access_token: ns.access_token, refresh_token: ns.refresh_token }) : { error: true };
            adopted = true;
            if (sw.error) { UI.closeModal(); UI.toast('Password changed. Please sign in again with the new password.'); return Auth.signOut(true); }
            if (sw.data && sw.data.session) Auth.session = sw.data.session;
          } finally { if (!adopted) { try { await rc.auth.signOut({ scope: 'local' }); } catch (e) { /* ignore */ } } }
          markActive(true);
          UI.closeModal(); UI.toast('Password changed. Other devices have been signed out.');
        });
      },
    });
  };
})(window);
