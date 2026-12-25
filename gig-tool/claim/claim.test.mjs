import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RULES, emptyClaim, fromSetList, check, routes, sheet, evidenceSheet, toText, toCSV, toHTML,
} from './claim.js';

const TODAY = '2026-12-25';

/** A Derry pub gig with one PRS writer and one IMRO writer, complete and ready. */
function ready() {
  const c = emptyClaim();
  Object.assign(c.performance, { date: '2026-11-20', date_source: 'person', billing: 'support', kind: 'pub_club_small_venue', ticketed: false });
  Object.assign(c.venue, { name: 'Example Bar', address: '1 Example Street', town: 'Derry', postcode: 'BT48 0AA', country: 'NI', confirmed_by_person: true });
  c.act.name = 'Example Band';
  c.writers = [
    { id: 'w1', name: 'Writer One', society: 'PRS', joined_on: '2024-03-02', effective_start: '2024-01-01' },
    { id: 'w2', name: 'Writer Two', society: 'IMRO', joined_on: '2023-05-01' },
  ];
  c.set_list = [
    { order: 1, title: 'Example Song', kind: 'own', writer_ids: ['w1', 'w2'], duration_s: 214, start_in_recording_s: 31.5, registered: { PRS: 'yes', IMRO: 'yes' }, confirmed_by_person: true },
    { order: 2, title: 'Example Cover', kind: 'cover', composer_text: 'A. Writer', original_performer: 'Some Band', duration_s: 180, start_in_recording_s: 260, confirmed_by_person: true },
  ];
  c.routes = [
    { society: 'PRS', submitter_writer_id: 'w1', already_reported: 'no' },
    { society: 'IMRO', submitter_writer_id: 'w2', already_reported: 'no' },
  ];
  c.evidence = [{ kind: 'recording', file: 'gig.wav' }];
  c.declaration.confirmed_true = true;
  return c;
}
const make = fn => { const c = ready(); fn?.(c); return c; };
const hits = (c, rule, today = TODAY, others) => check(c, today, others).filter(f => f.rule === rule);
const soloPRS = c => { c.writers = [c.writers[0]]; c.set_list[0].writer_ids = ['w1']; };
const prsJoined = (joined_on, effective_start = null) => c => Object.assign(c.writers[0], { joined_on, effective_start });
const addPRS = (c, w) => { c.writers.push({ id: 'w3', name: 'Writer Three', society: 'PRS', ...w }); c.set_list[0].writer_ids.push('w3'); };
const dated = (date, kind) => c => { c.performance.date = date; if (kind) c.performance.kind = kind; };

// rule: [routes it fires on, change that fires it, change that must not, today, today for the second]
const CASES = {
  date_missing: [[null], c => { c.performance.date = ''; }, null],
  date_future: [[null], dated('2026-12-26'), dated('2026-12-25')],
  venue_missing: [['PRS'], c => { c.venue.address = ' '; }, null],
  imro_uk_postcode: [['IMRO'], c => { c.venue.postcode = null; }, c => { c.venue.country = 'IE'; c.venue.postcode = null; }],
  no_member_on_night: [['PRS'], prsJoined('2027-01-05'), prsJoined('2026-11-20')],
  writer_not_member_yet: [['PRS'], c => addPRS(c, { joined_on: '2027-02-01' }), c => addPRS(c, { joined_on: '2025-02-01' })],
  backdated_join: [['PRS'], prsJoined('2026-12-01'), prsJoined('2026-11-20')],
  join_date_unknown: [['PRS'], prsJoined(null), prsJoined(null, '2024-01-01')],
  submitter_not_member: [['PRS'], c => { c.routes[0].submitter_writer_id = 'w2'; }, null],
  prs_small_venue_late: [['PRS'], null, null, '2027-11-21', '2027-11-20'],
  prs_small_venue_soon: [['PRS'], null, null, '2027-10-21', '2027-10-20'],
  prs_kind_unknown_late: [['PRS'], dated('2026-11-20', 'unknown'), dated('2026-11-20', 'unknown'), '2027-11-21', '2027-11-20'],
  prs_concert_late: [['PRS'], dated('2026-11-20', 'concert_venue'), dated('2026-11-20', 'concert_venue'), '2029-11-21', '2029-11-20'],
  prs_overseas_late: [['PRS'], c => { c.venue.country = 'IE'; }, c => { c.venue.country = 'IE'; }, '2028-11-21', '2028-11-20'],
  imro_quarter_passed: [['IMRO'], null, null, '2027-02-16', '2027-02-15'],
  imro_quarter_soon: [['IMRO'], null, null, '2027-01-25', '2027-01-24'],
  song_unconfirmed: [[null], c => { c.set_list[1].confirmed_by_person = false; }, null],
  song_unknown: [[null], c => { c.set_list[1].kind = 'unknown'; }, null],
  own_song_unregistered: [['PRS'], c => { c.set_list[0].registered.PRS = 'no'; }, null],
  own_song_registration_unknown: [['IMRO'], c => { c.set_list[0].registered = { PRS: 'yes' }; }, null],
  all_covers: [[null], c => c.set_list.shift(), null],
  cover_details: [['IMRO'], c => { c.set_list[1].original_performer = ''; }, null],
  cover_writer_missing: [['PRS'], c => { c.set_list[1].composer_text = null; }, null],
  duration_missing: [['PRS'], c => { delete c.set_list[0].duration_s; }, null],
  duration_odd: [[null], c => { c.set_list[0].duration_s = 44; }, c => { c.set_list[0].duration_s = 45; }],
  billing_unknown: [['PRS'], c => { c.performance.billing = 'unknown'; }, null],
  festival_details: [['PRS'], c => Object.assign(c.performance, { kind: 'festival', festival_name: 'Fest' }), c => Object.assign(c.performance, { kind: 'festival', festival_name: 'Fest', stage_name: 'Main' })],
  duplicate: [['IMRO'], c => { c.routes[1].already_reported = 'yes'; }, null],
  duplicate_unknown: [['PRS'], c => { c.routes[0].already_reported = 'unknown'; }, null],
  mixed_band: [[null], null, soloPRS],
  non_member_writer: [[null], c => { c.writers[1].society = 'NONE'; }, c => { c.writers[1].society = 'OTHER'; }],
  no_evidence: [[null], c => { c.evidence = []; }, null],
  own_licence: [['PRS'], c => { c.performance.own_licence = true; }, null],
  not_declared: [[null], c => { c.declaration.confirmed_true = false; }, null],
  act_missing: [[null], c => { c.act.name = ''; }, null],
  country_missing: [[null], c => { c.venue.country = ''; }, null],
  imro_venue_missing: [['IMRO'], c => { c.venue.town = ''; }, null],
  set_list_empty: [[null], c => { c.set_list = []; }, null],
  song_writers_missing: [[null], c => { c.set_list[0].writer_ids = []; }, null],
  no_society: [[null], c => { c.writers.forEach(w => { w.society = 'NONE'; }); }, null],
};

test('every rule has a case', () => assert.deepEqual(Object.keys(CASES), Object.keys(RULES)));
for (const [rule, [expected, fire, quiet, today, quietDay]] of Object.entries(CASES)) {
  test(`${rule}: fires`, () => {
    const f = hits(make(fire), rule, today);
    assert.deepEqual(f.map(x => x.route), expected);
    for (const x of f) {
      assert.equal(x.level, RULES[rule][0]);
      assert.ok(x.field);
      assert.doesNotMatch(x.message, /[{}]|undefined|null/);
    }
  });
  test(`${rule}: stays quiet`, () => assert.deepEqual(hits(make(quiet), rule, quietDay), []));
}

test('a finished mixed-band claim has no blocks or warnings, only the mixed-band line', () => {
  assert.deepEqual(check(ready(), TODAY).map(f => f.rule), ['mixed_band']);
});
test('check does not change the claim', () => {
  const c = ready(), before = structuredClone(c);
  check(c, TODAY); sheet(c, 'PRS', TODAY); evidenceSheet(c);
  assert.deepEqual(c, before);
});
test('an empty claim is blocked, and every export copes with it', () => {
  assert.ok(check(emptyClaim(), TODAY).some(f => f.level === 'block'));
  for (const s of [sheet(emptyClaim(), 'PRS', TODAY), evidenceSheet(emptyClaim())]) {
    for (const f of [toText, toCSV, toHTML]) assert.doesNotMatch(f(s), /undefined|NaN|\[object/);
  }
});

test('messages are filled in', () => {
  const msg = (rule, fn, today) => hits(make(fn), rule, today)[0].message;
  assert.equal(msg('prs_small_venue_late', null, '2027-12-25'), 'PRS stops taking small-venue gigs after 12 months. This one was over 13 months ago.');
  assert.equal(msg('prs_small_venue_soon', null, '2027-11-01'), 'Send this by 20 November 2027: PRS stops taking small-venue gigs after 12 months.');
  assert.equal(msg('imro_quarter_soon', null, '2027-02-01'), 'IMRO wants gigs from October to December 2026 by mid-February 2027. Check their site for the exact day.');
  assert.equal(msg('duration_odd', c => { c.set_list[0].duration_s = 905; }), '"Example Song" ran 15:05. Is that right?');
  assert.equal(msg('submitter_not_member', c => { c.routes = []; }), 'A PRS member has to send this one. Who will?');
  assert.equal(hits(make(c => { c.routes = []; }), 'submitter_not_member')[1].message, 'An IMRO member has to send this one. Who will?');
});

// ---------- rule details ----------

test('a gig abroad: warned after 2 years, blocked after 3', () => {
  const abroad = c => { c.venue.country = 'IE'; };
  const late = today => check(make(abroad), today).filter(f => f.route === 'PRS' && /_late$/.test(f.rule)).map(f => [f.rule, f.level]);
  assert.deepEqual(late('2028-11-20'), []);
  assert.deepEqual(late('2029-11-20'), [['prs_overseas_late', 'warn']]);
  assert.deepEqual(late('2029-11-21'), [['prs_concert_late', 'block']]);
  assert.match(hits(make(abroad), 'prs_concert_late', '2029-11-21')[0].message, /outside the UK/);
});
test('a backdated start is named', () => {
  assert.match(hits(make(prsJoined('2026-12-01')), 'backdated_join')[0].message, /backdates membership to 1 July 2026/);
});
test('PRS sheet notes follow where the gig was', () => {
  const notes = fn => sheet(make(fn), 'PRS', TODAY).notes.join('\n');
  const at = country => c => { c.venue.country = country; };
  assert.match(notes(), /claim reference number/);
  assert.doesNotMatch(notes(), /31 May|partner societ|3-year limit/);
  assert.match(notes(at('US')), /31 May/);
  assert.match(notes(at('DE')), /partner society/);
  assert.doesNotMatch(notes(at('DE')), /31 May/);
  assert.match(notes(at('IE')), /IMRO is on PRS's list/);
  const fest = c => Object.assign(c.performance, { kind: 'festival', festival_name: 'Fest', stage_name: 'Main' });
  assert.match(notes(fest), /doesn't name festivals/);
  assert.equal(routes(make(fest), TODAY)[0].deadline_exact, false);
});

test('a date only a file gave, or that does not exist, is not a date', () => {
  for (const date_source of ['file_metadata', 'unknown']) assert.equal(hits(make(c => { c.performance.date_source = date_source; }), 'date_missing').length, 1);
  for (const d of ['2026-02-29', '2026-13-01', '20/11/2026', '2026-11-20T23:30:00Z', null]) assert.equal(hits(make(dated(d)), 'date_missing').length, 1, String(d));
});
test('PRS wants a postcode in the UK only, but an address everywhere', () => {
  const abroad = c => { c.venue.country = 'IE'; c.venue.postcode = null; };
  assert.equal(hits(make(abroad), 'venue_missing').length, 0);
  assert.equal(hits(make(c => { abroad(c); c.venue.address = null; }), 'venue_missing')[0].message, "PRS needs the venue's full address.");
  assert.equal(hits(make(c => { c.venue.postcode = ''; }), 'venue_missing')[0].field, 'venue.postcode');
});
test('PRS membership starts on 1 January or 1 July; a given start date wins', () => {
  const blocked = (joined, gig, start) => hits(make(c => { prsJoined(joined, start)(c); c.performance.date = gig; }), 'no_member_on_night').some(f => f.route === 'PRS');
  assert.equal(blocked('2026-12-31', '2026-07-01'), false);
  assert.equal(blocked('2026-07-01', '2026-06-30'), true);
  assert.equal(blocked('2026-06-30', '2026-01-01'), false);
  assert.equal(blocked('2026-06-30', '2025-12-31'), true);
  assert.equal(blocked('2026-01-01', '2026-02-01', '2026-03-01'), true);
});
test('IMRO membership counts from the joining day', () => {
  const imro = d => hits(make(c => { c.writers[1].joined_on = d; }), 'no_member_on_night').map(f => f.route);
  assert.deepEqual(imro('2026-11-21'), ['IMRO']);
  assert.deepEqual(imro('2026-11-20'), []);
});
test('one society blocked does not block the other', () => {
  const blocks = check(ready(), '2027-11-21').filter(f => f.level === 'block');
  assert.deepEqual(blocks.map(f => [f.rule, f.route]), [['prs_small_venue_late', 'PRS']]);
});
test('a gig of unknown kind past 3 years is past both limits', () => {
  const c = make(dated('2026-11-20', 'unknown'));
  assert.equal(hits(c, 'prs_kind_unknown_late', '2029-11-20').length, 1);
  assert.equal(hits(c, 'prs_kind_unknown_late', '2029-11-21').length, 0);
  assert.equal(hits(c, 'prs_concert_late', '2029-11-21').length, 1);
});
test('"soon" stops once it is late', () => assert.equal(hits(ready(), 'prs_small_venue_soon', '2027-11-21').length, 0));
test('an all-covers set warns, and is not called a membership problem', () => {
  assert.equal(check(make(c => c.set_list.shift()), TODAY).some(f => f.level === 'block'), false);
  assert.equal(hits(make(c => { c.set_list.shift(); c.set_list[0].kind = 'unknown'; }), 'all_covers').length, 0);
});
test('length limits: 45 s, 15 min, and 25% from the registered length', () => {
  const odd = (d, reg) => hits(make(c => Object.assign(c.set_list[0], { duration_s: d, registered_duration_s: reg })), 'duration_odd').length;
  assert.deepEqual([odd(900), odd(901), odd(250, 200), odd(251, 200), odd(150, 200), odd(149, 200)], [0, 1, 0, 1, 0, 1]);
});
test('a length of zero, a fraction or text is missing for PRS and fine for IMRO', () => {
  for (const d of [0, -5, 1.5, '180', NaN]) assert.deepEqual(hits(make(c => { c.set_list[0].duration_s = d; }), 'duration_missing').map(f => f.route), ['PRS']);
});
test('the same gig already prepared is a duplicate', () => {
  const other = make(c => { c.venue.name = '  EXAMPLE  bar '; });
  assert.deepEqual(hits(ready(), 'duplicate', TODAY, [other]).map(f => f.route), ['PRS', 'IMRO']);
  soloPRS(other);
  assert.deepEqual(hits(ready(), 'duplicate', TODAY, [other]).map(f => f.route), ['PRS']);
  assert.equal(hits(ready(), 'duplicate', TODAY, [make(dated('2026-11-21'))]).length, 0);
});
test('a claim a person says they sent is a duplicate', () => {
  assert.equal(hits(make(c => { c.routes[0].submitted_on = '2026-12-01'; }), 'duplicate').length, 1);
});
test('a writer whose society is not known is asked about, not told', () => {
  assert.match(hits(make(c => { c.writers[1].society = 'UNKNOWN'; }), 'non_member_writer')[0].message, /^Is Writer Two with a society\?/);
});

// ---------- routes, deadlines, days ----------

test('an NI gig with one PRS and one IMRO writer: two routes, two dates', () => {
  const r = routes(ready(), TODAY);
  assert.deepEqual(r.map(x => [x.society, x.scheme, x.submitter_writer_id, x.deadline, x.deadline_exact, x.deadline_label]), [
    ['PRS', 'prs_gigs_and_clubs', 'w1', '2027-11-20', true, '20 November 2027'],
    ['IMRO', 'imro_abroad', 'w2', '2027-02-15', false, 'mid-February 2027'],
  ]);
});
test('schemes follow country, kind and ticketing', () => {
  const scheme = (fn, i) => routes(make(fn), TODAY)[i].scheme;
  assert.equal(scheme(c => { c.performance.kind = 'concert_venue'; }, 0), 'prs_concert');
  assert.equal(scheme(c => { c.performance.kind = 'festival'; c.venue.country = 'UK'; }, 0), 'prs_festival');
  assert.equal(scheme(c => { c.performance.kind = 'busking'; }, 0), 'unknown');
  const ie = t => c => { c.venue.country = 'IE'; c.performance.ticketed = t; };
  assert.equal(scheme(ie(true), 0), 'prs_overseas');
  assert.equal(scheme(ie(true), 1), 'imro_invoiced_event');
  assert.equal(scheme(ie(false), 1), 'imro_tours_residencies');
  assert.equal(scheme(ie(null), 1), 'unknown');
  assert.equal(scheme(c => { c.venue.country = 'DE'; }, 1), 'imro_abroad');
});
test('IMRO quarters, first and last days', () => {
  const by = d => routes(make(dated(d)), TODAY)[1].deadline;
  assert.deepEqual(['2026-01-01', '2026-03-31', '2026-04-01', '2026-06-30', '2026-07-01', '2026-09-30', '2026-10-01', '2026-12-31'].map(by),
    ['2026-05-15', '2026-05-15', '2026-08-15', '2026-08-15', '2026-10-15', '2026-10-15', '2027-02-15', '2027-02-15']);
});
test('month ends and leap days', () => {
  const by = (d, kind) => routes(make(dated(d, kind)), TODAY)[0].deadline;
  assert.equal(by('2024-02-29'), '2025-02-28');
  assert.equal(by('2025-02-28', 'concert_venue'), '2028-02-28');
  assert.equal(hits(make(dated('2026-03-31')), 'prs_small_venue_soon', '2027-02-28').length, 0);
  assert.equal(hits(make(dated('2026-03-31')), 'prs_small_venue_soon', '2027-03-01').length, 1);
});
test('no date, no deadline', () => assert.equal(routes(make(dated('')), TODAY)[0].deadline, null));
test('today as a Date is the day in Britain and Ireland, summer time included', () => {
  const c = make(dated('2026-07-02'));
  assert.equal(hits(c, 'date_future', new Date('2026-07-01T22:59:59Z')).length, 1);
  assert.equal(hits(c, 'date_future', new Date('2026-07-01T23:00:00Z')).length, 0);
  const winter = make(dated('2026-12-02'));
  assert.equal(hits(winter, 'date_future', new Date('2026-12-01T23:59:59Z')).length, 1);
  assert.equal(hits(winter, 'date_future', '2026-12-02T00:00:00Z').length, 0);
  assert.throws(() => check(c, 'tomorrow'), TypeError);
});

// ---------- from a set list ----------

const heard = [
  { title: 'One', start: 10.4, end: 200.6, sure: true, confirmed: true, kind: 'own', writer_ids: ['w1'] },
  { title: 'Guess', start: 210, end: 400, sure: true, confirmed: false, kind: 'cover', composer_text: 'Secret Writer', original_performer: 'Secret Band' },
  { title: 'Wild Guess', start: 410, end: 500, sure: false, confirmed: false, kind: 'own' },
];
test('fromSetList: seconds, order, and a fresh declaration', () => {
  const before = ready();
  const c = fromSetList(before, heard);
  assert.equal(before.set_list.length, 2);
  assert.deepEqual(c.set_list.map(s => [s.order, s.kind, s.duration_s, s.confirmed_by_person]), [[1, 'own', 190, true], [2, 'cover', 190, false], [3, 'unknown', 90, false]]);
  assert.equal(c.declaration.confirmed_true, false);
  assert.equal(c.performance.set_duration_s, 490);
  assert.equal(c.set_list[0].start_in_recording_s, 10.4);
});
test('fromSetList: only confirmed === true with a real title counts', () => {
  const one = s => fromSetList(emptyClaim(), [{ title: 'A', start: 0, end: 60, sure: true, confirmed: true, kind: 'own', ...s }]).set_list[0];
  assert.equal(one({}).confirmed_by_person, true);
  for (const s of [{ confirmed: 'yes' }, { confirmed: undefined }, { title: '' }, { title: '???' }, { title: 'Unknown' }, { title: 'Song 3' }]) assert.equal(one(s).confirmed_by_person, false);
  assert.equal(one({ kind: 'talking' }).kind, 'unknown');
  assert.equal(one({ sure: false }).kind, 'own');
});
test('fromSetList: impossible times leave the length missing', () => {
  for (const [start, end] of [[100, 90], [5, 5], [NaN, 10], [null, 10], [-5, 10], ['25:00', '25:10']]) {
    assert.equal(fromSetList(emptyClaim(), [{ title: 'A', start, end }]).set_list[0].duration_s, undefined);
  }
  assert.deepEqual(fromSetList(emptyClaim(), []).set_list, []);
});
test('clock times run past midnight and the gig keeps its billed date', () => {
  const c = fromSetList(ready(), [
    { title: 'A', start: '23:50', end: '23:55', sure: true, confirmed: true, kind: 'own' },
    { title: 'B', start: '23:58:30', end: '00:02', sure: true, confirmed: true, kind: 'own' },
    { title: 'C', start: '00:03', end: '00:07', sure: true, confirmed: true, kind: 'own' },
  ]);
  assert.deepEqual(c.set_list.map(s => [s.start_in_recording_s, s.duration_s]), [[0, 300], [510, 210], [780, 240]]);
  assert.deepEqual([c.performance.date, c.performance.set_start_local, c.performance.set_end_local, c.performance.set_duration_s], ['2026-11-20', '23:50', '00:07', 1020]);
  assert.deepEqual(evidenceSheet(c).songs.map(s => s.clock), ['23:50', '23:58', '00:03']);
});

// ---------- sheets ----------

test('an unconfirmed song is blocked and never named in any export', () => {
  const c = fromSetList(ready(), heard);
  assert.deepEqual(hits(c, 'song_unconfirmed').map(f => f.message), ['Listen to song 2 and tell us what it is.', 'Listen to song 3 and tell us what it is.']);
  for (const s of [sheet(c, 'PRS', TODAY), sheet(c, 'IMRO', TODAY), evidenceSheet(c)]) {
    for (const out of [JSON.stringify(s), toText(s), toCSV(s), toHTML(s)]) {
      assert.doesNotMatch(out, /Guess|Secret/);
      assert.match(out, /NOT CONFIRMED: song 2/);
    }
  }
  assert.equal(sheet(c, 'PRS', TODAY).ready, false);
  assert.match(toHTML(sheet(c, 'PRS', TODAY)), /Not ready to send/);
});
test('exports do not trust a hand-made sheet that names an unconfirmed song', () => {
  const s = { title: 'T', rows: [], songs: [{ order: 1, title: 'Guess', writers: 'Secret', duration: '3:00' }], notes: [] };
  for (const f of [toText, toCSV, toHTML]) { assert.doesNotMatch(f(s), /Guess|Secret/); assert.match(f(s), /not been submitted/); }
});
test('PRS sheet: fields in form order', () => {
  const s = sheet(ready(), 'PRS', TODAY);
  assert.deepEqual(s.rows, [
    ['Venue name', 'Example Bar'], ['Venue address', '1 Example Street'], ['Town or city', 'Derry'], ['Postcode', 'BT48 0AA'],
    ['Country', 'United Kingdom (Northern Ireland)'], ['Date of the gig', '20 November 2026'], ['Act that played', 'Example Band'], ['Headliner or support', 'Support'],
  ]);
  const { order, title, writers, duration } = s.songs[0];
  assert.deepEqual([order, title, writers, duration], [1, 'Example Song', 'Writer One, Writer Two', '3:34']);
  assert.deepEqual([s.ready, s.sender, s.sendBy], [true, 'Writer One', '20 November 2027']);
});
test('IMRO sheet: promoter, cover performers, its own sender and date', () => {
  const s = sheet(make(c => { c.promoter = { name: 'Pat', contact: '07000' }; }), 'IMRO', TODAY);
  assert.deepEqual(s.rows.map(r => r[0]), ['Venue', 'Address', 'Town', 'Country', 'Postcode', 'Date', 'Promoter, if any', 'Act']);
  assert.equal(s.songs[1].performer, 'Some Band');
  assert.deepEqual([s.sender, s.sendBy], ['Writer Two', 'mid-February 2027']);
  assert.doesNotMatch(toText(s), /07000/);
});
test('festival fields appear for festivals only', () => {
  const s = sheet(make(c => Object.assign(c.performance, { kind: 'festival', festival_name: 'Fest', stage_name: 'Main' })), 'PRS', TODAY);
  assert.deepEqual(s.rows.slice(-2), [['Festival', 'Fest'], ['Stage', 'Main']]);
});
test('songs come out in the order played', () => {
  assert.deepEqual(sheet(make(c => c.set_list.reverse()), 'PRS', TODAY).songs.map(s => s.order), [1, 2]);
});
test('a society nobody belongs to gives a blocked sheet; a wrong name throws', () => {
  assert.equal(sheet(make(soloPRS), 'IMRO', TODAY).ready, false);
  assert.throws(() => sheet(ready(), 'ASCAP', TODAY), RangeError);
});
test('start times are only on the evidence sheet', () => {
  const c = make(c2 => { c2.performance.set_start_local = '21:00'; });
  for (const so of ['PRS', 'IMRO']) assert.doesNotMatch(toText(sheet(c, so, TODAY)), /start in|clock|21:0|0:31/i);
  const e = evidenceSheet(c);
  assert.deepEqual(e.songs.map(s => [s.start, s.clock]), [['0:31', '21:00'], ['4:20', '21:03']]);
  assert.match(toHTML(e), /not a claim form/);
});
test('promoter contact is on the evidence sheet only when asked for', () => {
  const c = make(c2 => { c2.promoter = { name: 'Pat', contact: '07000' }; });
  assert.doesNotMatch(toText(evidenceSheet(c)), /07000/);
  assert.match(toText(evidenceSheet(c, { contact: true })), /07000/);
});
test('no money anywhere, even when the claim holds a ticket price', () => {
  const c = make(c2 => { c2.box_office = { attendance: 80, ticket_price: 12.5, currency: 'GBP' }; });
  for (const s of [sheet(c, 'PRS', TODAY), sheet(c, 'IMRO', TODAY), evidenceSheet(c)]) {
    for (const f of [toText, toCSV, toHTML]) assert.doesNotMatch(f(s), /[£€]|GBP|EUR|12\.5/);
  }
});
test('every export opens by saying it has not been submitted, and marks what is unverified', () => {
  for (const so of ['PRS', 'IMRO']) for (const f of [toText, toCSV, toHTML]) {
    const out = f(sheet(ready(), so, TODAY));
    const said = out.indexOf('Prepared for a person to check and send. It has not been submitted to ' + so);
    assert.ok(said > 0 && said < out.indexOf('Example Street'));
    assert.match(out, /Unverified:/);
  }
});
test('CSV: formulas are defused, quotes doubled, one record per line', () => {
  for (const bad of ['=1+1', '+44', '-2', '@SUM(A1)', '\t=1', '\r\n=1', ' =1', '＝1']) {
    const csv = toCSV(sheet(make(c => { c.set_list[0].title = bad; c.venue.name = bad; }), 'PRS', TODAY));
    const cells = csv.replace(/^\ufeff/, '').split('\r\n').flatMap(l => l.split(/,(?=")/));
    assert.ok(cells.filter(x => x.startsWith('"\'')).length >= 2, bad);
    for (const x of cells) assert.doesNotMatch(x, /^"\s*[=+\-@＝]/);
  }
  const csv = toCSV(sheet(make(c => { c.set_list[0].title = 'Say "hi",\nyou'; }), 'PRS', TODAY));
  assert.match(csv, /"Say ""hi"", you"/);
});
test('HTML: everything escaped, nothing loaded from elsewhere', () => {
  const x = `<img src=x onerror="alert(1)">'&`;
  const c = make(c2 => {
    c2.venue.name = c2.venue.address = c2.act.name = c2.set_list[0].title = c2.set_list[1].composer_text = c2.writers[0].name = x;
    c2.promoter = { name: x }; c2.evidence = [{ kind: 'other', note: x }]; c2.set_list[0].registered.PRS = 'no';
  });
  for (const s of [sheet(c, 'PRS', TODAY), sheet(c, 'IMRO', TODAY), evidenceSheet(c)]) {
    const html = toHTML(s);
    assert.doesNotMatch(html, /<img|<script|https?:|url\(|"alert/);
    assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;&#39;&amp;/);
  }
});
