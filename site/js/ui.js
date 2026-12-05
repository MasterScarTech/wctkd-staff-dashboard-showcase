/* UI primitives: icons, modal / bottom sheet, confirm, toast, small render helpers. */
(function (global) {
  'use strict';
  const U = global.U;

  const P = {
    check: '<path d="M20 6 9 17l-5-5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    swap: '<path d="M16 3h5v5"/><path d="M21 3l-7 7"/><path d="M8 21H3v-5"/><path d="M3 21l7-7"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    chevL: '<path d="m15 18-6-6 6-6"/>',
    chevR: '<path d="m9 18 6-6-6-6"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    note: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5M12 3v12"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5M12 15V3"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    trash: '<path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>',
    archive: '<rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8M10 12h4"/>',
    restore: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
    flame: '<path d="M12 22c4 0 7-2.7 7-7 0-3-1.6-5.4-3.5-7.2-.4 1.8-1.4 3-2.5 3.7.3-3.4-1.3-6.4-4-8.5.2 3-1.4 5.3-3 7.2C4.6 11.8 5 13.3 5 15c0 4.3 3 7 7 7z"/>',
    star: '<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z"/>',
    trophy: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/>',
    up: '<path d="m18 15-6-6-6 6"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>',
    alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
    msg: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    award: '<circle cx="12" cy="8" r="6"/><path d="M15.5 13 17 22l-5-3-5 3 1.5-9"/>',
    file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  };
  function icon(name, cls) {
    return '<svg class="ic ' + (cls || '') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (P[name] || '') + '</svg>';
  }

  /* ---------- modal / bottom sheet ---------- */
  let current = null;
  let lastFocus = null;
  function openModal(opts) {
    closeModal(true);
    lastFocus = document.activeElement;
    const root = document.getElementById('modal-root');
    const wrap = document.createElement('div');
    wrap.className = 'modal-wrap';
    wrap.innerHTML =
      '<div class="modal-backdrop" data-close></div>' +
      '<div class="modal ' + (opts.size || '') + '" role="dialog" aria-modal="true" aria-labelledby="modal-title">' +
        '<div class="modal-grip" aria-hidden="true"></div>' +
        '<header class="modal-head"><div><h2 id="modal-title">' + opts.title + '</h2>' + (opts.subtitle ? '<p class="modal-sub">' + opts.subtitle + '</p>' : '') + '</div>' +
        '<button class="icon-btn" data-close aria-label="Close">' + icon('x') + '</button></header>' +
        '<div class="modal-body">' + (opts.body || '') + '</div>' +
        (opts.footer ? '<footer class="modal-foot">' + opts.footer + '</footer>' : '') +
      '</div>';
    root.appendChild(wrap);
    document.body.classList.add('modal-open');
    requestAnimationFrame(() => wrap.classList.add('in'));
    const m = { el: wrap, onClose: opts.onClose, close: () => closeModal() };
    current = m;
    wrap.addEventListener('click', e => { if (e.target.closest('[data-close]')) closeModal(); });
    if (opts.onMount) opts.onMount(wrap.querySelector('.modal'), m);
    const f = wrap.querySelector('[autofocus]') || null;
    if (f && window.matchMedia('(min-width: 760px)').matches) setTimeout(() => f.focus(), 60);
    else wrap.querySelector('.modal').setAttribute('tabindex', '-1'), setTimeout(() => wrap.querySelector('.modal') && wrap.querySelector('.modal').focus({ preventScroll: true }), 30);
    return m;
  }
  function closeModal(immediate) {
    if (!current) return;
    const m = current; current = null;
    const cb = m.onClose;
    m.el.classList.remove('in');
    const remove = () => { m.el.remove(); if (!current) document.body.classList.remove('modal-open'); };
    if (immediate) remove(); else setTimeout(remove, 180);
    if (cb) cb();
    if (lastFocus && lastFocus.focus && document.body.contains(lastFocus) && !immediate) try { lastFocus.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
  }
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && current) closeModal(); });

  /** Promise-based confirm. requireText: user must type this word to enable OK. date: { label, value } adds a date field. */
  function confirmDlg(o) {
    return new Promise(resolve => {
      let done = false;
      const finish = v => { if (done) return; done = true; resolve(v); };
      openModal({
        title: U.esc(o.title || 'Are you sure?'), size: 'small',
        body: '<p class="confirm-msg">' + (o.message || '') + '</p>' +
          (o.requireText ? '<label class="field"><span>Type <b>' + U.esc(o.requireText) + '</b> to confirm</span><input id="confirm-text" autocomplete="off" autocapitalize="characters"></label>' : '') +
          (o.date ? '<label class="field"><span>' + U.esc(o.date.label) + '</span><input type="date" id="confirm-date" value="' + U.esc(o.date.value || '') + '" max="' + U.esc(o.date.max || '') + '"></label>' : ''),
        footer: '<button class="btn ghost" data-close>Cancel</button><button class="btn ' + (o.danger ? 'danger' : 'primary') + '" id="confirm-ok"' + (o.requireText ? ' disabled' : '') + '>' + U.esc(o.ok || 'Confirm') + '</button>',
        onClose: () => finish(false),
        onMount: el => {
          const ok = el.querySelector('#confirm-ok');
          // o.date: resolves with the chosen date (YYYY-MM-DD; the default if left empty) instead of true
          ok.addEventListener('click', () => { const d = el.querySelector('#confirm-date'); finish(d ? (d.value || o.date.value) : true); closeModal(); });
          const t = el.querySelector('#confirm-text');
          if (t) t.addEventListener('input', () => { ok.disabled = t.value.trim().toUpperCase() !== o.requireText.toUpperCase(); });
        },
      });
    });
  }

  /* ---------- toast ---------- */
  let toastTimer = null;
  function toast(msg, opts) {
    opts = opts || {};
    const el = document.getElementById('toast');
    clearTimeout(toastTimer);
    el.className = 'toast ' + (opts.type || '');
    el.innerHTML = '<span class="toast-msg">' + msg + '</span>' + (opts.action ? '<button class="toast-btn" id="toast-action">' + U.esc(opts.action) + '</button>' : '');
    if (opts.action) el.querySelector('#toast-action').addEventListener('click', () => { hideToast(); opts.onAction && opts.onAction(); });
    requestAnimationFrame(() => el.classList.add('show'));
    toastTimer = setTimeout(hideToast, opts.ms || (opts.action ? 6000 : 2800));
  }
  function hideToast() { const el = document.getElementById('toast'); el.classList.remove('show'); }

  /* ---------- small render helpers ---------- */
  function schoolTag(s) { return '<span class="tag ' + (s === 'Hoover' ? 'tag-hoo' : 'tag-inv') + '">' + U.esc(s) + '</span>'; }
  function ptsBadge(n) { return '<span class="pts ' + U.ptsClass(n) + '">' + U.fmtPts(n) + '</span>'; }
  function progressBar(pct, label) {
    return '<div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '"' + (label ? ' aria-label="' + U.esc(label) + '"' : '') + '><div class="progress-fill" style="width:' + pct + '%"></div></div>';
  }
  function empty(iconName, title, text, actionHtml) {
    return '<div class="empty">' + icon(iconName, 'empty-ic') + '<h3>' + title + '</h3>' + (text ? '<p>' + text + '</p>' : '') + (actionHtml || '') + '</div>';
  }
  function options(list, selected) {
    return list.map(o => { const v = typeof o === 'object' ? o.value : o; const l = typeof o === 'object' ? o.label : o; return '<option value="' + U.esc(v) + '"' + (String(v) === String(selected) ? ' selected' : '') + '>' + U.esc(l) + '</option>'; }).join('');
  }
  function stars(n) {
    let h = '<span class="stars" aria-label="' + n + ' out of 5">';
    for (let i = 1; i <= 5; i++) h += '<span class="star ' + (i <= n ? 'on' : '') + '">' + icon('star') + '</span>';
    return h + '</span>';
  }
  function buzz() { try { if (navigator.vibrate) navigator.vibrate(8); } catch (e) { /* ignore */ } }

  global.UI = { icon, openModal, closeModal, confirmDlg, toast, hideToast, schoolTag, ptsBadge, progressBar, empty, options, stars, buzz };
})(window);
