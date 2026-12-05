/*
 * LEVELS & CHECKLIST LIBRARY: the owner's "Assistant Instructor Path" and per-level checklist sheets.
 * Transcribed word for word from the sheets. Only the ALL CAPS was turned into normal capitalization.
 * The Development sheet also carries the items from the owner's 2024 Pages checklist
 * (source-sheets/ai-development-checklist-2024.txt) that aren't on any sheet, marked "2024" below.
 * The sheets' own spellings are kept (e.g. "Tieing", "Maam", "SUP", "MAT").
 *
 * These are the DEFAULT templates. the owner edits the live copies in Settings > Level checklists.
 * Edits are saved with the rest of the data, and "Restore sheet" brings back the version below.
 */
(function (global) {
  'use strict';

  const LEVELS = [
    'Assistant Instructor in Development',
    'Junior Assistant Instructor',
    'Assistant Instructor',
    'Senior Assistant Instructor',
    'Instructor',
  ];

  /* ======================================================================================
   * CHECKLIST MAPPING (fixed, confirmed by the owner): a person AT level X works on the sheet
   * TITLED X, i.e. what they do while at that level. Finishing it, plus the age/time rules from
   * the path overview, earns level X+1.
   *   Assistant Instructor in Development -> Development sheet (to become Junior)
   *   Junior Assistant Instructor         -> Junior sheet      (to become Assistant)
   *   Assistant Instructor                -> Assistant sheet   (to become Senior)
   *   Senior Assistant Instructor         -> Senior sheet      (to become Instructor)
   *   Instructor                          -> no checklist (top of the path)
   *   Unassigned                          -> no checklist until a level is assigned
   * ====================================================================================== */
  const CHECKLIST_LEVELS = 4;           // sheets exist for levels 0..3
  /** Which sheet (level index) a person at `level` (null = Unassigned) works on, or null for none. */
  function sheetForLevel(level) {
    return level === null || level === undefined || level < 0 || level >= CHECKLIST_LEVELS ? null : level;
  }

  /* Path overview, the description under each numbered level. */
  const LEVEL_BLURBS = [
    "Welcome to the team! You'll start developing the fundamentals and knowledge of becoming a World Class instructor!",
    'Develop the skills to not only teach Tae Kwon Do effectively but become a role model for students.',
    'With experience and skills come more responsibility. You are becoming more valuable to the daily operations of your dojang!',
    'With growing skillsets and confidence in your abilities you continue to compound your impact on the lives of students.',
    'The future is filled with opportunity in and out of our dojang. Instructor positions can create a fulfilling career and future path!',
  ];

  /*
   * Path overview, the "To be a ..." boxes = requirements to REACH that level.
   * minAge / minMonths are the numbers used by the profile counters. minMonths is time at the level below.
   * Level 0 (in Development) has no box on the overview: it's where everyone starts.
   */
  const REACH = [
    null,
    { age: '14 and older', minAge: 14, time: 'Instant eligibility', minMonths: 0,
      goal: 'Knowledge and execution of white belt through double black stripe curriculum', benefit: 'First raise' },
    { age: '15 and older', minAge: 15, time: '6 months', minMonths: 6,
      goal: 'Knowledge and execution of black belt curriculum, warm-up and teaching fundamentals', benefit: 'Raise' },
    { age: '16 and older', minAge: 16, time: '6 months', minMonths: 6,
      goal: 'Integrated into the school with events, student progress and skills', benefit: 'Raise & responsibility' },
    { age: '17 and older', minAge: 17, time: '6 months', minMonths: 6,
      goal: 'More responsibilities and impact in our organization', benefit: 'Raise, responsibility & opportunities' },
  ];

  /* ---------------- the checklist sheets ---------------- */
  const it = (id, title, details) => ({ id, title, details: details || [] });

  // Blocks that repeat word for word on the Junior, Assistant and Senior sheets.
  const WHITE_COLOR = ['All Forms', 'All Self-Defense', 'All Board Breaking'];
  const LITTLE_TIGERS = ['White Belt - 4 Steps', 'Yellow Stripe - 4 Steps w/ Hands', 'Green Stripe - 8 Steps w/ Hands', 'Blue & Higher - 12 Steps w/ Hands', 'Little Tiger Warm-Up'];
  const FIRST_DAN = ['Koryo', 'Moo-il Il Jang', 'Moo-il Ee Jang'];
  const MAT = ['Move with Purpose', 'Answer Appropriately', 'Think Ahead'];
  const SUP = ['Safety & Structure', 'Upgrade Effort & Technique', 'Praise Specifics & by Name'];
  const TARGETS = ['Small Target', 'Shields', 'Noodles'];
  const PARTNER = ['Engaging', 'Safe', 'Adjusting to Their Level & Demeanor', 'Challenging Appropriately'];
  const TEACHING_BASICS = ['Introducing Yourself to Students', 'Bowing & Respectful Nature', 'Answering Yes Sir/Maam', 'Demoing Like a Beast', 'How to Introduce New Techniques'];
  const WARMUP = ['White Belt', 'Little Tiger', 'Color Belt', 'Family/Adult', 'Black Belt', '3.0', 'Focused', 'Energetic', 'Physically Prepped'];
  const CURRICULUM = ['Appropriate Amount', 'Managing Time', 'Mirror Image', 'Repetition', 'Layering Emphasis While Teaching'];
  const TIP_LINE = 'Understanding Student Tip Progress and Recommending Tips to Instructors';
  const METHODS = ['Show It (Demo)', 'Say It', 'Do It (Repetition)', 'Feel It (Physical Touch)', 'Praise It'];
  const PRO_JR = ['Cleaning Procedures', 'No Dating Staff/Students', 'Attend Special Events', 'Assist in Birthday Parties', 'Socially Responsible'];
  const PRO_SR = PRO_JR.concat(['Assist in Adult Classes', 'Oversee Junior Instructor Development']);

  const SHEETS = [
    { // 0
      overview: '14 Years & older / Assist 2x per week',
      note: '',
      items: [
        it('dev-white', 'White Belt', ['8 Steps', '8 Steps with Blocks & Punches', '3 Secrets to a Punch', 'Kicking Stance Basics', 'Front Snap Kick', 'Roundhouse Kick', 'Foot to Foot Side Kick']),
        it('dev-split-yellow', 'Split Yellow Belt', ['Form', 'Self-Defense Blocks 1 & 2', 'Hammer Fist Board Break']),
        it('dev-yellow', 'Yellow Belt', ['Form', 'Self-Defense 1 & 2', 'Self-Defense Attack', 'Side Kick Board Break']),
        it('dev-green-stripe', 'Green Stripe', ['Form', 'Self-Defense 1 & 2', 'Elbow Strike Board Break']),
        it('dev-green', 'Green Belt', ['Form', 'Self-Defense 1 & 2', 'Self-Defense Attacks & Joonbi', 'Axe Kick Board Break']),
        it('dev-blue-stripe', 'Blue Stripe Belt', ['Form', 'Self-Defense 1 & 2', 'Palm Strike Board Break']),
        it('dev-blue', 'Blue Belt', ['Form', 'Self-Defense 1 & 2', 'Side Falling', 'Back Kick Board Break']),
        it('dev-red-stripe', 'Red Stripe Belt', ['Form', 'Self-Defense 1 & 2', 'Knifehand Board Break']),
        it('dev-red', 'Red Belt', ['Form', 'Self-Defense 1 & 2', 'Spinning Kick Board Break', 'Front Fall' /* 2024 */]),
        it('dev-black-stripe', 'Black Stripe Belt', ['Form', 'Self-Defense 1 & 2', 'Back Fall & Cover', 'Flying Side Kick Board Break', 'Jumping Front Snap Kick Board Break']),
        it('dev-double-black', 'Double Black Stripe', ['3 Forms', 'Self-Defense 1 - 3', '3 Board Breaks']),
        it('dev-appearance', 'Appearance Fundamentals', ['Smile', 'Proper Posture', '4 Second Bow', 'Uniform Neat & Clean']),
        it('dev-assisting', 'Assisting Fundamentals', ['Tieing a Belt', 'Tieing a Hogu', 'Being a Partner', 'Supporting the Head Instructor', 'Standard Warm-Up',
          /* 2024 */ 'Learn Students Names', 'Introducing Yourself to Parents', 'Space/Safety/Team Awareness', 'Always Be Watching Your Students']),
        it('dev-pro', 'Professionalism', ['On Time', 'Train 2x per Week', 'Test Regularly', 'Cover & Get Covers', 'Positive State & Attitude',
          /* 2024 */ 'WC Code of Honor', 'Appropriate Conversations in the School', 'Cleaning Skillsets', 'Constant Inspections of Mat and School', 'Outside the School Conduct and Conversations']),
        // From the 2024 Pages checklist: items not on any sheet that don't fit an existing group.
        it('dev-2024', 'Additional (2024 Checklist)', ['Teaching Memorization', 'Physical Touch Appropriate Protocols']),
      ],
    },
    { // 1
      overview: '14+ Years old/ Assist 2x per week / minimum 6 months',
      note: '',
      items: [
        it('jr-white-color', 'White & Color Belt Curriculum', WHITE_COLOR),
        it('jr-little-tigers', 'Little Tigers', LITTLE_TIGERS),
        it('jr-1st-dan', '1st Dan Black Belt', FIRST_DAN),
        it('jr-mat', 'MAT', MAT),
        it('jr-sup', 'SUP', SUP),
        it('jr-targets', 'Target Holding', TARGETS),
        it('jr-partner', 'Being a Good Partner', PARTNER),
        it('jr-essay', "Essay on How You've Developed as an Assistant Instructor and What You Need to Work on in Your Future Development", []),
        it('jr-teaching-basics', 'Teaching Basics', TEACHING_BASICS),
        it('jr-warmup', 'Warm-Up Teaching', WARMUP),
        it('jr-curriculum', 'Curriculum Teaching', CURRICULUM),
        it('jr-tkd-fundamentals', 'Tae Kwon Do Fundamentals', ['Sparring Fundamentals', 'What Makes a Good Board Break', '6 Fundamental Kicks']),
        it('jr-methods', '5 Teaching Methods', METHODS),
        it('jr-pro', 'Professionalism', PRO_JR),
      ],
    },
    { // 2
      overview: '15+ Years old/ Assist 2x+ per week / minimum 6 months',
      note: '',
      items: [
        it('ai-white-color', 'White & Color Belt Curriculum', WHITE_COLOR),
        it('ai-little-tigers', 'Little Tigers', LITTLE_TIGERS),
        it('ai-1st-dan', '1st Dan Black Belt', FIRST_DAN),
        it('ai-mat', 'MAT', MAT),
        it('ai-sup', 'SUP', SUP),
        it('ai-targets', 'Target Holding', TARGETS.concat(['Board Holding'])),
        it('ai-partner', 'Being a Good Partner', PARTNER),
        it('ai-essay', 'Essay on Why You Should Be Considered to Be a Senior Instructor', []),
        it('ai-teaching-basics', 'Teaching Basics', TEACHING_BASICS),
        it('ai-warmup', 'Warm-Up Teaching', WARMUP),
        it('ai-curriculum', 'Curriculum Teaching', CURRICULUM.concat([TIP_LINE])),
        it('ai-methods', '5 Teaching Methods', METHODS),
        it('ai-pro', 'Professionalism', PRO_SR),
      ],
    },
    { // 3
      overview: '16+ Years old/ Assist 2x+ per week / minimum 6 months',
      note: 'Interested in next opportunities? See your head instructor for more information.',
      items: [
        it('sr-white-color', 'White & Color Belt Curriculum', WHITE_COLOR),
        it('sr-little-tigers', 'Little Tigers', LITTLE_TIGERS),
        it('sr-1st-dan', '1st Dan Black Belt', FIRST_DAN),
        it('sr-mat', 'MAT', MAT),
        it('sr-sup', 'SUP', SUP),
        it('sr-targets', 'Target Holding', TARGETS.concat(['Board Holding'])),
        it('sr-partner', 'Being a Good Partner', PARTNER.concat(['Private Lessons'])),
        it('sr-intro', 'Introductory Lessons', ['3 Rules of TKD', 'Fundamentals', 'Matching Needs']),
        it('sr-teaching-basics', 'Teaching Basics', TEACHING_BASICS),
        it('sr-class-mgmt', 'Class Management', ['Giving & Recommending Tips', 'Starting Class', 'Following Up with Students and Parents', 'Answering Parent Questions', 'Promoting Special Events']),
        it('sr-curriculum', 'Curriculum Teaching', CURRICULUM.concat([TIP_LINE])),
        it('sr-methods', '5 Teaching Methods', METHODS),
        it('sr-pro', 'Professionalism', PRO_SR),
      ],
    },
  ];

  /** Fresh, deep-copied default templates, keyed by sheet (level index). */
  function defaultTemplates() {
    return SHEETS.map((s, i) => ({
      level: i, overview: s.overview, note: s.note,
      items: s.items.map(x => ({ id: x.id, title: x.title, details: x.details.slice() })),
    }));
  }

  global.WCTLevels = { LEVELS, CHECKLIST_LEVELS, LEVEL_BLURBS, REACH, sheetForLevel, defaultTemplates };
})(window);
