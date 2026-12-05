// Node check: state -> rows -> state -> rows is stable (no phantom writes after a refetch).
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const store = {}; const win = { localStorage: { getItem: k => store[k] || null, setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } }, crypto: require('crypto').webcrypto, navigator: { onLine: true }, addEventListener() {}, removeEventListener() {} };
win.window = win;
const ctx = vm.createContext(Object.assign(win, { console, document: { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible' }, setTimeout, clearTimeout, setInterval, clearInterval }));
for (const f of ['util.js', 'levels.js', 'mock-seed.js', 'seed.js', 'store.js', 'cloud.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '../site/js', f), 'utf8'), ctx, { filename: f });
const S = win.Store, C = win.WCTCloud;
S.init(new win.LocalStorageAdapter('x'));
// exercise most mutation paths
const k = S.listStaff()[0].id, l = S.listStaff()[1].id;
S.setLevel(k, 0, { by: 'T', date: '2026-10-01' }); S.promote(k, 'T');
S.toggleSubTask(S.listTasks(k)[0].id, 0); S.toggleTask(S.listTasks(k)[1].id);
S.addTask(k, 'Custom thing', ['a', 'b']);
const r = S.setAttendance({ date: '2026-10-05', staffId: k, school: 'Inverness', type: 'noshow_cover', enteredBy: 'T', coverStaffId: l });
S.setAttendance({ date: '2026-10-05', staffId: l, school: 'Inverness', type: 'late', enteredBy: 'T' });
S.deleteScore(r.created[0], 'T', 'oops');
S.addScore({ date: '2026-10-05', staffId: l, school: 'Inverness', type: 'adjust', points: 1.5, reason: 'x', enteredBy: 'T' });
S.addNote({ date: '2026-10-05', staffId: k, kind: 'feedback', author: 'T', text: 'hi' });
S.addReview({ staffId: k, month: '2026-10', teaching: 4, energy: 5, leadership: 3, comment: 'ok', reviewer: 'T' });
S.addOverride({ date: '2026-10-06', staffId: k, school: 'Inverness', type: 'off' });
S.markPerkGiven(k, S.listMilestones()[0].id, 'T');
S.addTemplateItem(0, { title: 'New group', details: 'x\ny' });
S.updateStaff(l, { birthDate: '2010-05-01', phone: '555' }); S.archiveStaff(l, true);
S.updateStaff(k, { notes: 'Private profile note' });
const st1 = JSON.parse(JSON.stringify(S.raw()));
const rows1 = C.computeRows(st1);
const maps = {}; C.TABLES.forEach(t => { maps[t.name] = new Map(); });
// simulate what Postgres hands back: numeric as number, timestamps with +00:00
for (const v of rows1.values()) { const row = JSON.parse(v.json); for (const key of Object.keys(row)) if (typeof row[key] === 'string' && /T\d\d:\d\d:\d\d\.\d{3}Z$/.test(row[key])) row[key] = row[key].replace('Z', '+00:00'); maps[v.t].set(v.id, Object.assign(row, { updated_at: '2026-10-05T01:02:03.456789+00:00' })); }
const st2 = S.normalize(C.stateFromRows(maps, st1.settings, {}));
const rows2 = C.computeRows(st2);
let diffs = 0;
for (const [key, v] of rows1) { const w = rows2.get(key); if (!w || w.json !== v.json) { diffs++; if (diffs < 6) console.log('DIFF', key.replace('\u0001', ':'), '\n  ', v.json, '\n  ', w && w.json); } }
for (const key of rows2.keys()) if (!rows1.has(key)) { diffs++; console.log('EXTRA', key); }
const counts = {}; for (const v of rows1.values()) counts[v.t] = (counts[v.t] || 0) + 1;
console.log('rows per table', JSON.stringify(counts));
// private profile notes must travel in staff_private, never on the staff row (security item #7)
const staffRows = Array.from(rows1.values()).filter(v => v.t === 'staff');
if (staffRows.some(v => 'notes' in v.row)) { diffs++; console.log('FAIL staff rows still carry notes'); }
if (!Array.from(rows1.values()).some(v => v.t === 'staff_private' && v.row.notes === 'Private profile note')) { diffs++; console.log('FAIL staff_private row missing'); }
if (st2.staff.find(s => s.id === k).notes !== 'Private profile note') { diffs++; console.log('FAIL note lost on round trip'); }
console.log(diffs ? 'ROUNDTRIP FAIL ' + diffs : 'ROUNDTRIP PASS (' + rows1.size + ' rows identical after server round trip)');
process.exit(diffs ? 1 : 0);
