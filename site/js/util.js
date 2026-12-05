/* World Class Staff Dashboard: shared helpers (no dependencies). */
(function (global) {
  'use strict';

  const DOW_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const DOW_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  function uid(prefix) {
    const r = (global.crypto && crypto.randomUUID) ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
    return (prefix || 'id') + '_' + r;
  }

  function pad(n) { return String(n).padStart(2, '0'); }

  /** Local YYYY-MM-DD for a Date. */
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function todayYmd() { return ymd(new Date()); }
  /** Calendar date at the schools (America/Chicago), the same clock as wct_today() in the database. */
  function chicagoYmd(date) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(date || new Date());
    const g = t => parts.find(p => p.type === t).value;
    return g('year') + '-' + g('month') + '-' + g('day');
  }
  function parseYmd(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
  function addDays(s, n) { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); }
  function dowOf(s) { return parseYmd(s).getDay(); }
  function monthKey(s) { return s.slice(0, 7); }
  function monthLabel(key) { const [y, m] = key.split('-').map(Number); return MONTHS[m - 1] + ' ' + y; }
  /** 'YYYY-MM' (or a full date: only the month is used) -> 'Mar 2027'. Age eligibility is shown to the month only. */
  function monthShort(key) { const [y, m] = key.split('-').map(Number); return MONTHS[m - 1].slice(0, 3) + ' ' + y; }

  function fmtDateLong(s) {
    const d = parseYmd(s);
    return DOW_NAMES[d.getDay()] + ', ' + MONTHS[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear();
  }
  function fmtDateShort(s) {
    if (!s) return '';
    const d = parseYmd(s);
    return DOW_SHORT[d.getDay()] + ' ' + MONTHS[d.getMonth()].slice(0, 3) + ' ' + d.getDate();
  }
  function fmtDateTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    let h = d.getHours(); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12;
    return MONTHS[d.getMonth()].slice(0, 3) + ' ' + d.getDate() + ', ' + h + ':' + pad(d.getMinutes()) + ' ' + ap;
  }

  /** '15:30' -> {h:15,m:30} */
  function splitTime(t) { if (!t) return null; const [h, m] = t.split(':').map(Number); return { h, m }; }
  function fmtTime(t, withAmPm) {
    const p = splitTime(t); if (!p) return '';
    const ap = p.h >= 12 ? 'PM' : 'AM'; const h = p.h % 12 || 12;
    return h + ':' + pad(p.m) + (withAmPm ? ' ' + ap : '');
  }
  function fmtRange(a, b) {
    if (!a && !b) return '';
    if (!b) return fmtTime(a, true);
    const pa = splitTime(a), pb = splitTime(b);
    const same = (pa.h >= 12) === (pb.h >= 12);
    return (same ? fmtTime(a) : fmtTime(a, true)) + '–' + fmtTime(b, true);
  }

  /**
   * Parse a time typed by a person or found in a spreadsheet.
   * Accepts '3:30 PM', '3:30pm', '15:30', '3pm', Excel fractions (0.645833).
   * Bare times without AM/PM use a school-hours guess: 1:00-6:59 => PM, 7:00-11:59 => AM.
   * Returns 'HH:MM' or null.
   */
  function parseTime(v, guessPmFor) {
    if (v === null || v === undefined) return null;
    if (typeof v === 'number') {
      if (v >= 0 && v < 1) { const mins = Math.round(v * 1440); return pad(Math.floor(mins / 60)) + ':' + pad(mins % 60); }
      return null;
    }
    let s = String(v).trim().toLowerCase().replace(/\./g, '');
    if (!s) return null;
    if (/^0?\.\d+$/.test(s)) return parseTime(parseFloat(s));
    const m = s.match(/^(\d{1,2})(?::?(\d{2}))?\s*(am|pm|a|p)?$/);
    if (!m) return null;
    let h = parseInt(m[1], 10); const min = m[2] ? parseInt(m[2], 10) : 0; const ap = m[3];
    if (min > 59 || h > 23) return null;
    if (ap) {
      if (h > 12 || h === 0) return null;
      if (ap[0] === 'p' && h !== 12) h += 12;
      if (ap[0] === 'a' && h === 12) h = 0;
    } else if (h >= 1 && h <= 6) {
      h += 12; // school hours: '3:30' means afternoon
    } else if (guessPmFor && h < 12) {
      h += 12;
    }
    return pad(h) + ':' + pad(min);
  }

  /** Excel serial date -> YYYY-MM-DD */
  function excelSerialToYmd(n) {
    const ms = Math.round((n - 25569) * 86400 * 1000);
    const d = new Date(ms);
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  }

  /** Parse '2026-10-12', '10/12/2026', '10/12/26', Excel serials. */
  function parseDate(v) {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number') return v > 20000 && v < 80000 ? excelSerialToYmd(v) : null;
    const s = String(v).trim();
    if (!s) return null;
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return m[1] + '-' + pad(m[2]) + '-' + pad(m[3]);
    m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
    if (m) { let y = +m[3]; if (y < 100) y += 2000; return y + '-' + pad(m[1]) + '-' + pad(m[2]); }
    if (/^\d{5}(\.\d+)?$/.test(s)) return parseDate(parseFloat(s));
    return null;
  }

  function parseDow(v) {
    if (v === null || v === undefined) return null;
    const s = String(v).trim().toLowerCase();
    if (!s) return null;
    const idx = DOW_NAMES.findIndex(d => d.toLowerCase() === s || d.toLowerCase().slice(0, 3) === s.slice(0, 3) && s.length >= 3);
    if (idx >= 0) return idx;
    const alt = { tues: 2, thur: 4, thurs: 4, weds: 3 };
    return alt[s] !== undefined ? alt[s] : null;
  }

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function fmtPts(n) {
    const v = Math.round(n * 100) / 100;
    if (v > 0) return '+' + v;
    if (v < 0) return '\u2212' + Math.abs(v);
    return '0';
  }
  function ptsClass(n) { return n > 0 ? 'pos' : n < 0 ? 'neg' : 'zero'; }

  /** RFC 4180-ish CSV parser. Returns array of arrays. */
  function parseCSV(text) {
    text = text.replace(/^\uFEFF/, '');
    const rows = []; let row = []; let field = ''; let i = 0; let q = false;
    while (i < text.length) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { field += '"'; i += 2; continue; } q = false; i++; continue; }
        field += c; i++; continue;
      }
      if (c === '"') { q = true; i++; continue; }
      if (c === ',') { row.push(field); field = ''; i++; continue; }
      if (c === '\r') { i++; continue; }
      if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; continue; }
      field += c; i++;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows.filter(r => r.some(x => String(x).trim() !== ''));
  }

  function toCSV(rows) {
    return rows.map(r => r.map(v => {
      const s = v === null || v === undefined ? '' : String(v);
      return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }).join(',')).join('\r\n') + '\r\n';
  }

  function download(filename, content, mime) {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mime || 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = filename;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  /** Normalize a person's name for matching: 'a.  sample' == 'A. Sample' == 'A Sample'. */
  function normName(s) { return String(s || '').toLowerCase().replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim(); }

  /** 'YYYY-MM-DD' + n calendar months (clamped to the month's last day: Aug 31 + 6 mo = Feb 28/29). */
  function addMonths(s, n) {
    const [y, m, d] = s.split('-').map(Number);
    const t = new Date(y, m - 1 + n, 1);
    const last = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
    return ymd(new Date(t.getFullYear(), t.getMonth(), Math.min(d, last)));
  }
  /** Whole months + leftover days from `from` to `to` (both 'YYYY-MM-DD'). Negative spans return zeros. */
  function monthsBetween(from, to) {
    if (!from || !to || to < from) return { months: 0, days: 0 };
    let months = 0;
    while (addMonths(from, months + 1) <= to) months++;
    const base = parseYmd(addMonths(from, months)), end = parseYmd(to);
    return { months, days: Math.round((end - base) / 86400000) };
  }
  /** Age in whole years on a date. */
  function ageOn(birth, on) {
    if (!birth) return null;
    const [by, bm, bd] = birth.split('-').map(Number), [y, m, d] = on.split('-').map(Number);
    return y - by - ((m < bm || (m === bm && d < bd)) ? 1 : 0);
  }

  global.U = {
    addMonths, monthsBetween, ageOn,
    DOW_NAMES, DOW_SHORT, MONTHS, uid, pad, ymd, todayYmd, chicagoYmd, parseYmd, addDays, dowOf, monthKey, monthLabel, monthShort,
    fmtDateLong, fmtDateShort, fmtDateTime, fmtTime, fmtRange, parseTime, parseDate, parseDow, excelSerialToYmd,
    esc, fmtPts, ptsClass, parseCSV, toCSV, download, normName,
  };
})(window);
