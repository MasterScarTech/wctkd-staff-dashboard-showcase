/*
 * Seed structure for a brand-new local state (levels templates, placeholder milestones, settings).
 * The PUBLIC copy of this file carries NO staff names and NO shift times (security item #1):
 * the real roster lives only in Supabase (behind RLS). Tests, mock mode and the build tools load
 * js/mock-seed.js first, which supplies window.WCTSeedData with the real roster; it is never deployed.
 */
(function (global) {
  'use strict';

  const SCHEDULE_EFFECTIVE = '2026-08-03';

  // Read lazily: mock mode loads js/mock-seed.js after this file.
  //   STAFF  = [name, schools]        SHIFTS = [school, name, day (0=Sun..6=Sat), start, end] (24h)
  function buildSeed() {
    const DATA = global.WCTSeedData || {};
    const STAFF = Array.isArray(DATA.STAFF) ? DATA.STAFF : [];
    const SHIFTS = Array.isArray(DATA.SHIFTS) ? DATA.SHIFTS : [];
    const now = new Date().toISOString();
    const staff = STAFF.map(([name, schools], i) => ({
      id: 'st_seed' + String(i + 1).padStart(2, '0'),
      name, schools: schools.slice(), level: null, levelSince: '', levelHistory: [],
      birthDate: '', under16: null, phone: '', email: '', notes: '', archived: false, archivedAt: null, createdAt: now,
    }));
    const byName = Object.fromEntries(staff.map(s => [s.name, s.id]));
    const shifts = SHIFTS.map(([school, name, dow, start, end], i) => ({
      id: 'sh_seed' + String(i + 1).padStart(2, '0'),
      staffId: byName[name], school, dow, start, end, role: '', from: SCHEDULE_EFFECTIVE, to: '',
    }));
    return {
      version: 1,
      staff, shifts, overrides: [], scores: [], deletedScores: [], notes: [], tasks: [], reviews: [], milestoneAwards: [],
      // PLACEHOLDERS ONLY. Thresholds and perks are for the owner to set in Settings > Milestones & rewards.
      milestones: [
        { id: 'ms_placeholder1', points: 5, perk: 'Placeholder perk (edit me)' },
        { id: 'ms_placeholder2', points: 10, perk: 'Placeholder perk (edit me)' },
        { id: 'ms_placeholder3', points: 20, perk: 'Placeholder perk (edit me)' },
      ],
      levelTemplates: global.WCTLevels.defaultTemplates(),
      settings: { enteredBy: '', enteredByHistory: [], schoolFilter: 'all', lastBackupAt: null },
      meta: {
        seededAt: now,
        seedSource: DATA.seedSource || 'Supabase (World Class Staff Dashboard)',
      },
    };
  }

  global.WCTSeed = { buildSeed, SCHEDULE_EFFECTIVE };
})(window);
