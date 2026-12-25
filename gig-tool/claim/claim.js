// Prepares a live performance claim for PRS for Music and IMRO. It never sends one.
//
// PRS's rules were read on www.prsformusic.com on 25 December 2026 (its live royalties page and its
// "Reporting live performances" terms). PRS's help site and everything from IMRO were read as search
// extracts only. Nobody has seen the logged-in forms, so whatever rests on an assumption is marked
// "Unverified" on the sheets.
//
// check() returns findings with `route`: "PRS" or "IMRO" when a finding belongs to one society,
// null when it holds for every route. A "block" stops its own route only; a null one stops all.
//
// Two fields the rules need are not in the v1 schema, so they are added here:
//   performance.own_licence            true if the band licensed the gig itself (rule own_licence)
//   set_list[].registered_duration_s   registered length in seconds (rule duration_odd)

const SOCIETIES = ['PRS', 'IMRO'];
const NAMES = { PRS: 'PRS for Music', IMRO: 'IMRO' };
const A = { PRS: 'a PRS', IMRO: 'an IMRO' };
const KINDS = ['own', 'cover', 'traditional', 'improvised', 'unknown'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December'];
const DAY = 86400;

/** The rules' levels and wording. The first 34 are the schema's x-rules, in its order. */
export const RULES = {
  date_missing: ['block', 'What date was the gig?'],
  date_future: ['block', "This gig hasn't happened yet. Check the date."],
  venue_missing: ['block', "PRS needs the venue's full address and postcode."],
  imro_uk_postcode: ['block', "IMRO won't take a UK gig, Northern Ireland included, without the venue's postcode."],
  no_member_on_night: ['block', "None of the writers was {a_society} member on the date of this gig, so {society} won't pay for it."],
  writer_not_member_yet: ['warn', "{name} joined after this gig, so can't be paid for it. The others still can."],
  backdated_join: ['warn', "{name} joined after this gig but in the same half-year. PRS backdates membership to {start}, but its terms also rule out gigs from before you joined. Ask PRS before you claim."],
  join_date_unknown: ['warn', "When did {name} join {society}? Gigs before that aren't paid."],
  submitter_not_member: ['block', '{A_society} member has to send this one. Who will?'],
  prs_small_venue_late: ['block', 'PRS stops taking small-venue gigs after 12 months. This one was {age} ago.'],
  prs_small_venue_soon: ['warn', 'Send this by {deadline}: PRS stops taking small-venue gigs after 12 months.'],
  prs_kind_unknown_late: ['warn', "If this was a pub or small club, it's too late to claim. If it was a proper concert venue you have 3 years."],
  prs_concert_late: ['block', 'This gig is over 3 years old. PRS only looks at those if you contact them directly.'],
  prs_overseas_late: ['warn', "PRS's terms give 2 years for gigs outside the UK. Its live royalties page says 3. Ask PRS."],
  imro_quarter_passed: ['warn', "IMRO's date for this gig was {deadline_label}. It may be turned down as out of date range, or held for the next round."],
  imro_quarter_soon: ['info', 'IMRO wants gigs from {quarter} by {deadline_label}. Check their site for the exact day.'],
  song_unconfirmed: ['block', 'Listen to song {n} and tell us what it is.'],
  song_unknown: ['block', "We couldn't name song {n}. The list must include everything you played."],
  own_song_unregistered: ['block', "Register {song} with {society} first. An unregistered song isn't paid."],
  own_song_registration_unknown: ['warn', 'Is {song} registered with {society}, under exactly that title?'],
  all_covers: ['warn', 'These are all covers. The royalties go to the people who wrote them, not to you.'],
  cover_details: ['block', 'IMRO needs the writer and performer of {song}.'],
  cover_writer_missing: ['warn', 'Who wrote {song}? It helps PRS pay the right person.'],
  duration_missing: ['block', 'How long was {song}?'],
  duration_odd: ['warn', '{song} ran {m}:{ss}. Is that right?'],
  billing_unknown: ['block', 'Were you the main act or the support?'],
  festival_details: ['block', 'Which festival, and which stage?'],
  duplicate: ['block', 'This gig has already been reported to {society}. Only one of you should send it.'],
  duplicate_unknown: ['warn', 'Has anyone else in the band, or a publisher, already reported this gig to {society}?'],
  mixed_band: ['info', "Some of you are with PRS and some with IMRO. There's one sheet for each. Tell both that the other has been told."],
  non_member_writer: ['warn', "{name} isn't with a society, so their share won't be paid to them."],
  no_evidence: ['warn', 'Keep a poster, a booking message or a signed set list. PRS checks some gigs and may ring the venue.'],
  own_licence: ['warn', "Songs whose live rights you took back from PRS for this gig can't be claimed. Other writers' songs and shares still can."],
  not_declared: ['block', "Read it through, then tick that it's what you played."],
  // Added here: fields the schema marks required that no x-rule checks.
  act_missing: ['block', 'What name did you play under?'],
  country_missing: ['block', 'Which country was the gig in?'],
  imro_venue_missing: ['block', "IMRO needs the venue's name and town."],
  set_list_empty: ['block', 'Add the songs you played.'],
  song_writers_missing: ['block', 'Who wrote {song}?'],
  no_society: ['block', 'Which of the writers is with PRS or IMRO? One of them has to send the claim.'],
};

// ---------- dates: plain calendar arithmetic, no time zones ----------

const pad = n => String(n).padStart(2, '0');
const iso = (y, m, d) => `${String(y).padStart(4, '0')}-${pad(m)}-${pad(d)}`;
const monthDays = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

function parts(s) {
  const m = typeof s === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const [y, mo, d] = m.slice(1).map(Number);
  return y >= 1000 && mo >= 1 && mo <= 12 && d >= 1 && d <= monthDays(y, mo) ? [y, mo, d] : null;
}
const validDate = s => (parts(s) ? s : null);

/** Adds months; a day the target month lacks becomes its last day (29 Feb + 12 = 28 Feb). */
function addMonths(s, n) {
  const [y, m, d] = parts(s);
  const i = y * 12 + m - 1 + n;
  const y2 = Math.floor(i / 12), m2 = (i % 12) + 1;
  return iso(y2, m2, Math.min(d, monthDays(y2, m2)));
}
const dayNumber = s => { const [y, m, d] = parts(s); return Date.UTC(y, m - 1, d) / 864e5; };
const longDate = s => { const p = parts(s); return p ? `${p[2]} ${MONTHS[p[1] - 1]} ${p[0]}` : ''; };

/** "YYYY-MM-DD" as is; a Date or timestamp becomes the calendar day in Britain and Ireland. */
function dayOf(today = new Date()) {
  if (validDate(today)) return today;
  const t = today instanceof Date ? today
    : typeof today === 'number' || (typeof today === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(today)) ? new Date(today) : null;
  if (!t || Number.isNaN(t.getTime())) throw new TypeError('today must be a Date or "YYYY-MM-DD"');
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' });
  const p = Object.fromEntries(f.formatToParts(t).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

function ageOf(date, today) {
  let n = 0;
  while (addMonths(date, n + 1) <= today) n++;
  return `${addMonths(date, n) === today ? '' : 'over '}${n} months`;
}

function imroDeadline(date) {
  const [y, m] = parts(date);
  const q = Math.floor((m - 1) / 3);
  const month = [5, 8, 10, 2][q], year = q === 3 ? y + 1 : y;
  return {
    deadline: iso(year, month, 15), // "mid-month": IMRO names the exact day each round
    label: `mid-${MONTHS[month - 1]} ${year}`,
    quarter: `${['January to March', 'April to June', 'July to September', 'October to December'][q]} ${y}`,
  };
}

// ---------- small helpers ----------

/** One-line text: no control characters, line breaks or invisible direction marks. */
const clean = v => (v == null ? '' : String(v))
  .replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028-\u202e\u2066-\u2069\ufeff]+/g, ' ').trim();
const blank = v => clean(v) === '';
/** A title that only says there isn't one. */
const noTitle = v => blank(v) || /^(\?+|-+|(unknown|untitled|unnamed)( (song|track))?|(song|track) \d+)$/i.test(clean(v));
const confirmed = s => s.confirmed_by_person === true && !noTitle(s.title);
const goodLength = n => Number.isInteger(n) && n >= 1;
const clockLength = s => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
};
const country = c => { const v = clean(c.venue?.country).toUpperCase(); return v === 'UK' ? 'GB' : v; };
const inUK = c => ['GB', 'NI'].includes(country(c));
function countryName(code) {
  if (code === 'GB') return 'United Kingdom';
  if (code === 'NI') return 'United Kingdom (Northern Ireland)';
  try { return (code && new Intl.DisplayNames(['en-GB'], { type: 'region' }).of(code)) || ''; } catch { return code; }
}
const songs = c => [...(c.set_list ?? [])].sort((a, b) => a.order - b.order);
const writerIndex = c => new Map((c.writers ?? []).map(w => [w.id, w]));
const societiesOf = c => SOCIETIES.filter(s => (c.writers ?? []).some(w => w.society === s));

/** The writers of the band's own songs in this set. */
function setWriters(c) {
  const ids = new Set(songs(c).filter(s => s.kind === 'own').flatMap(s => s.writer_ids ?? []));
  return (c.writers ?? []).filter(w => ids.has(w.id));
}
const ownWriters = (s, index) => (s.writer_ids ?? []).map(id => index.get(id)).filter(Boolean);

function effectiveStart(w) {
  if (validDate(w.effective_start)) return w.effective_start;
  const p = parts(w.joined_on);
  if (!p) return null;
  return w.society === 'PRS' ? iso(p[0], p[1] < 7 ? 1 : 7, 1) : w.joined_on;
}

// ---------- building a claim ----------

export function emptyClaim() {
  return {
    schema_version: '1',
    status: 'draft',
    performance: {
      date: '', date_source: 'unknown', billing: 'unknown', kind: 'unknown', ticketed: null,
      festival_name: null, stage_name: null, set_duration_s: null, set_start_local: null,
      set_end_local: null, part_of_tour: null, own_licence: null,
    },
    venue: { name: '', address: null, town: null, postcode: null, country: '', confirmed_by_person: false },
    promoter: null,
    box_office: null,
    act: { name: '' },
    writers: [],
    set_list: [],
    routes: [],
    evidence: [],
    declaration: { confirmed_true: false, confirmed_by: null, confirmed_at: null },
  };
}

function clockSeconds(v) {
  const m = typeof v === 'string' && /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(v.trim());
  if (!m) return null;
  const [h, mi, s] = [m[1], m[2], m[3] ?? 0].map(Number);
  return h < 24 && mi < 60 && s < 60 ? h * 3600 + mi * 60 + s : null;
}
const isTime = v => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/**
 * Returns a new claim with its set list replaced. `start` and `end` are seconds into the recording,
 * or clock times "HH:MM[:SS]", which may run past midnight. Only `confirmed: true` counts as a
 * person's word; `sure` is the listener's own opinion and never confirms anything. A song may also
 * carry any set_list detail (writer_ids, composer_text, original_performer, registered, ...).
 * The declaration is cleared, because the person has not read the new list.
 */
export function fromSetList(claim, list) {
  const out = structuredClone(claim);
  const first = clockSeconds(list[0]?.start);
  const extras = ['writer_ids', 'composer_text', 'original_performer', 'publisher', 'prs_tunecode',
    'iswc', 'registered', 'registered_duration_s', 'match_confidence'];
  out.set_list = list.map((s, i) => {
    let start = isTime(s.start) ? s.start : null;
    let length = isTime(s.start) && isTime(s.end) ? s.end - s.start : null;
    const from = clockSeconds(s.start), to = clockSeconds(s.end);
    if (from !== null) {
      if (first !== null) start = (from - first + DAY) % DAY;
      if (to !== null) length = (to - from + DAY) % DAY;
    }
    const yes = s.confirmed === true && !noTitle(s.title);
    const item = {
      order: i + 1,
      title: clean(s.title),
      kind: KINDS.includes(s.kind) && (yes || (s.sure === true && !noTitle(s.title))) ? s.kind : 'unknown',
      confirmed_by_person: yes,
    };
    for (const k of extras) if (s[k] !== undefined) item[k] = structuredClone(s[k]);
    if (length !== null && Math.round(length) >= 1) item.duration_s = Math.round(length);
    if (start !== null) item.start_in_recording_s = start;
    return item;
  });
  const p = out.performance;
  const last = out.set_list.at(-1);
  const begin = out.set_list[0]?.start_in_recording_s;
  const span = last?.start_in_recording_s + last?.duration_s - begin;
  p.set_duration_s = span >= 1 ? Math.round(span) : null;
  if (first !== null) {
    const hm = t => `${pad(Math.floor(t / 3600))}:${pad(Math.floor((t % 3600) / 60))}`;
    p.set_start_local = hm(first);
    const end = clockSeconds(list.at(-1).end);
    if (end !== null) p.set_end_local = hm(end);
  }
  out.declaration = { confirmed_true: false, confirmed_by: null, confirmed_at: null };
  out.status = 'draft';
  return out;
}

// ---------- routes ----------

function schemeOf(c, society) {
  const where = country(c), kind = c.performance?.kind;
  if (!where) return 'unknown';
  if (society === 'IMRO') {
    if (where !== 'IE') return 'imro_abroad';
    return { true: 'imro_invoiced_event', false: 'imro_tours_residencies' }[c.performance?.ticketed] ?? 'unknown';
  }
  if (!inUK(c)) return 'prs_overseas';
  return { pub_club_small_venue: 'prs_gigs_and_clubs', concert_venue: 'prs_concert', festival: 'prs_festival' }[kind] ?? 'unknown';
}

/** One route per society among the writers, worked out afresh from the gig's facts. */
export function routes(claim, today) {
  const now = dayOf(today);
  const date = validDate(claim.performance?.date);
  return societiesOf(claim).map(society => {
    const kept = (claim.routes ?? []).find(r => r.society === society) ?? {};
    const scheme = schemeOf(claim, society);
    let deadline = null, label = '', exact = false;
    if (date && society === 'IMRO') ({ deadline, label } = imroDeadline(date));
    else if (date) {
      // Kind of venue unknown: show the earlier limit, which is safe either way.
      deadline = addMonths(date, { prs_concert: 36, prs_festival: 36, prs_overseas: 24 }[scheme] ?? 12);
      label = longDate(deadline);
      exact = ['prs_gigs_and_clubs', 'prs_concert'].includes(scheme); // PRS names no limit for festivals
    }
    return {
      society, scheme,
      submitter_writer_id: kept.submitter_writer_id ?? null,
      deadline, deadline_exact: exact, deadline_label: label,
      deadline_passed: deadline !== null && now > deadline,
      already_reported: kept.submitted_on ? 'yes' : kept.already_reported ?? 'unknown',
      submitted_on: kept.submitted_on ?? null,
      reference: kept.reference ?? null,
    };
  });
}

// ---------- the rules ----------

const fill = (text, v) => text.replace(/\{(\w+)\}/g, (_, k) => v[k]);

const gigKey = c => [c.performance?.date, c.venue?.name, c.act?.name]
  .map(v => clean(v).toLowerCase().replace(/\s+/g, ' ')).join('\n');

/**
 * Runs every rule. `others` (optional) is the list of claims already prepared, for spotting the
 * same gig twice; don't include this one.
 */
export function check(claim, today, others = []) {
  const now = dayOf(today);
  const c = claim, p = c.performance ?? {}, v = c.venue ?? {};
  const found = [];
  const add = (rule, route, field, values = {}, message = RULES[rule][1]) => {
    const text = fill(message, { society: route, a_society: A[route], A_society: route && A[route][0].toUpperCase() + A[route].slice(1), ...values });
    found.push({ rule, level: RULES[rule][0], route, field, message: text });
  };
  const list = songs(c);
  const own = list.filter(s => s.kind === 'own');
  const at = s => `set_list[${c.set_list.indexOf(s)}]`;
  const writerAt = w => `writers[${c.writers.indexOf(w)}]`;
  const nameOf = s => (confirmed(s) ? `"${clean(s.title)}"` : `song ${s.order}`);
  const index = writerIndex(c);
  const theirs = setWriters(c);
  const paths = routes(c, now);
  const date = validDate(p.date);

  // The gig
  if (!date || p.date_source !== 'person') add('date_missing', null, 'performance.date');
  if (date && date > now) add('date_future', null, 'performance.date');
  if (blank(c.act?.name)) add('act_missing', null, 'act.name');
  if (!country(c)) add('country_missing', null, 'venue.country');
  if (!paths.length) add('no_society', null, 'writers');

  // The songs
  if (!list.length) add('set_list_empty', null, 'set_list');
  for (const s of list) {
    if (s.confirmed_by_person !== true) add('song_unconfirmed', null, `${at(s)}.confirmed_by_person`, { n: s.order });
    if (!KINDS.includes(s.kind) || s.kind === 'unknown' || noTitle(s.title)) add('song_unknown', null, `${at(s)}.title`, { n: s.order });
    if (s.kind === 'own' && !ownWriters(s, index).length) add('song_writers_missing', null, `${at(s)}.writer_ids`, { song: nameOf(s) });
    if (goodLength(s.duration_s)) {
      const d = s.duration_s, reg = s.registered_duration_s;
      if (d < 45 || d > 900 || (goodLength(reg) && Math.abs(d - reg) > reg * 0.25)) {
        const song = nameOf(s);
        add('duration_odd', null, `${at(s)}.duration_s`, { song: song[0].toUpperCase() + song.slice(1), m: Math.floor(d / 60), ss: pad(d % 60) });
      }
    }
  }
  if (list.length && !list.some(s => ['own', 'improvised', 'unknown'].includes(s.kind))) add('all_covers', null, 'set_list');

  // The people
  for (const w of theirs) {
    if (w.society === 'NONE') add('non_member_writer', null, `${writerAt(w)}.society`, { name: clean(w.name) || 'this writer' });
    else if (w.society === 'UNKNOWN') {
      add('non_member_writer', null, `${writerAt(w)}.society`, { name: clean(w.name) || 'this writer' },
        "Is {name} with a society? If not, their share won't be paid to them.");
    }
  }
  if (paths.length === 2) add('mixed_band', null, 'writers');

  for (const r of paths) {
    const so = r.society, scheme = r.scheme;
    const members = theirs.filter(w => w.society === so);

    if (date) {
      const late = members.filter(w => effectiveStart(w) > date);
      // Songs with no writer named yet are asked about above; don't claim to know who wrote them.
      if (own.length && own.every(s => ownWriters(s, index).length) && late.length === members.length) {
        add('no_member_on_night', so, 'writers');
      } else if (late.length < members.length) {
        for (const w of late) add('writer_not_member_yet', so, `${writerAt(w)}.joined_on`, { name: clean(w.name) || 'this writer' });
      }
      if (so === 'PRS') {
        for (const w of members) {
          const start = effectiveStart(w);
          if (start && start <= date && validDate(w.joined_on) && date < w.joined_on) {
            add('backdated_join', so, `${writerAt(w)}.joined_on`, { name: clean(w.name) || 'this writer', start: longDate(start) });
          }
        }
      }
    }
    for (const w of members) if (!effectiveStart(w)) add('join_date_unknown', so, `${writerAt(w)}.joined_on`, { name: clean(w.name) || 'this writer' });
    if (index.get(r.submitter_writer_id)?.society !== so) add('submitter_not_member', so, 'routes.submitter_writer_id');

    const same = others.some(o => o !== c && date && !blank(v.name) && !blank(c.act?.name)
      && gigKey(o) === gigKey(c) && societiesOf(o).includes(so));
    if (r.already_reported === 'yes' || same) add('duplicate', so, 'routes.already_reported');
    else if (r.already_reported !== 'no') add('duplicate_unknown', so, 'routes.already_reported');

    for (const s of own) {
      const reg = s.registered?.[so] ?? 'unknown';
      if (reg === 'no') add('own_song_unregistered', so, `${at(s)}.registered.${so}`, { song: nameOf(s) });
      else if (reg !== 'yes') add('own_song_registration_unknown', so, `${at(s)}.registered.${so}`, { song: nameOf(s) });
    }

    if (so === 'PRS') {
      const abroad = scheme === 'prs_overseas';
      if ([v.name, v.address, v.town].some(blank) || (!abroad && blank(v.postcode))) {
        const field = ['name', 'address', 'town', 'postcode'].find(k => blank(v[k]));
        add('venue_missing', so, `venue.${field}`, {}, abroad ? "PRS needs the venue's full address." : undefined);
      }
      if (!p.billing || p.billing === 'unknown') add('billing_unknown', so, 'performance.billing');
      if (p.kind === 'festival' && (blank(p.festival_name) || blank(p.stage_name))) {
        add('festival_details', so, blank(p.festival_name) ? 'performance.festival_name' : 'performance.stage_name');
      }
      if (p.own_licence === true) add('own_licence', so, 'performance.own_licence');
      for (const s of list) {
        if (!goodLength(s.duration_s)) add('duration_missing', so, `${at(s)}.duration_s`, { song: nameOf(s) });
        if (s.kind === 'cover' && blank(s.composer_text)) add('cover_writer_missing', so, `${at(s)}.composer_text`, { song: nameOf(s) });
      }
      if (date) {
        const past = months => now > addMonths(date, months);
        if (scheme === 'prs_gigs_and_clubs') {
          if (past(12)) add('prs_small_venue_late', so, 'performance.date', { age: ageOf(date, now) });
          else if (past(11)) add('prs_small_venue_soon', so, 'performance.date', { deadline: r.deadline_label });
        } else if (abroad) {
          if (past(36)) {
            add('prs_concert_late', so, 'performance.date', {}, 'This gig is over 3 years old, past every limit PRS gives for gigs outside the UK. Contact them directly.');
          } else if (past(24)) add('prs_overseas_late', so, 'performance.date');
        } else if (past(36)) add('prs_concert_late', so, 'performance.date'); // unknown kind too: past both limits
        else if (scheme === 'unknown' && past(12)) add('prs_kind_unknown_late', so, 'performance.kind');
      }
    } else {
      if (blank(v.name) || blank(v.town)) add('imro_venue_missing', so, blank(v.name) ? 'venue.name' : 'venue.town');
      if (inUK(c) && blank(v.postcode)) add('imro_uk_postcode', so, 'venue.postcode');
      for (const s of list) {
        if (s.kind === 'cover' && (blank(s.composer_text) || blank(s.original_performer))) {
          add('cover_details', so, `${at(s)}.${blank(s.composer_text) ? 'composer_text' : 'original_performer'}`, { song: nameOf(s) });
        }
      }
      if (date && date <= now) {
        const q = imroDeadline(date);
        const values = { quarter: q.quarter, deadline_label: q.label };
        if (now > q.deadline) add('imro_quarter_passed', so, 'performance.date', values);
        else if (dayNumber(q.deadline) - dayNumber(now) <= 21) add('imro_quarter_soon', so, 'performance.date', values);
      }
    }
  }

  if (!(c.evidence ?? []).length) add('no_evidence', null, 'evidence');
  if (c.declaration?.confirmed_true !== true) add('not_declared', null, 'declaration.confirmed_true');
  return found;
}

// ---------- sheets ----------

const BILLING = { headline: 'Headliner', support: 'Support', equal_bill: 'Equal billing', only_act: 'Only act on the bill' };
const MISSING = 'MISSING';
const orMissing = x => (blank(x) ? MISSING : clean(x));
/** The only way a title gets onto a sheet. */
const sheetTitle = s => (confirmed(s) ? clean(s.title) : `NOT CONFIRMED: song ${s.order}`);

const gigTitle = c => [clean(c.act?.name), clean(c.venue?.name), longDate(c.performance?.date)].filter(Boolean).join(', ');

function writersText(s, index) {
  if (!confirmed(s)) return ''; // a writer's name can give a guessed title away
  if (s.kind === 'own') return ownWriters(s, index).map(w => clean(w.name)).join(', ') || MISSING;
  if (!blank(s.composer_text)) return clean(s.composer_text);
  return { traditional: 'Traditional', cover: MISSING }[s.kind] ?? '';
}

/** What to type into one society's online form, in order. For a person to check and send. */
export function sheet(claim, society, today) {
  if (!SOCIETIES.includes(society)) throw new RangeError('society must be "PRS" or "IMRO"');
  const c = claim, p = c.performance ?? {}, v = c.venue ?? {};
  const index = writerIndex(c);
  const r = routes(c, today).find(x => x.society === society);
  const mine = check(c, today).filter(f => f.route === society || f.route === null);
  const blocks = mine.filter(f => f.level === 'block').map(f => f.message);
  if (!r) blocks.push(`None of the writers is with ${society}, so there is nothing to send to ${society}.`);
  const uk = inUK(c), prs = society === 'PRS';
  const date = longDate(p.date) || MISSING;

  const rows = prs
    ? [
      ['Venue name', orMissing(v.name)],
      ['Venue address', orMissing(v.address)],
      ['Town or city', orMissing(v.town)],
      ['Postcode', uk ? orMissing(v.postcode) : clean(v.postcode)],
      ['Country', orMissing(countryName(country(c)))],
      ['Date of the gig', date],
      ['Act that played', orMissing(c.act?.name)],
      ['Headliner or support', BILLING[p.billing] ?? MISSING],
      ...(p.kind === 'festival' ? [['Festival', orMissing(p.festival_name)], ['Stage', orMissing(p.stage_name)]] : []),
    ]
    : [
      ['Venue', orMissing(v.name)],
      ['Address', clean(v.address)],
      ['Town', orMissing(v.town)],
      ['Country', orMissing(countryName(country(c)))],
      [uk ? 'Postcode' : 'Postcode or Eircode', uk ? orMissing(v.postcode) : clean(v.postcode)],
      ['Date', date],
      ['Promoter, if any', clean(c.promoter?.name)],
      ['Act', orMissing(c.act?.name)],
    ];

  const list = songs(c).map(s => {
    const row = {
      order: s.order, title: sheetTitle(s), writers: writersText(s, index),
      duration: goodLength(s.duration_s) ? clockLength(s.duration_s) : MISSING, confirmed: confirmed(s),
    };
    if (prs) row.tunecode = row.confirmed ? clean(s.prs_tunecode) : '';
    else row.performer = !row.confirmed ? '' : s.kind === 'cover' ? orMissing(s.original_performer) : clean(s.original_performer);
    return row;
  });
  const columns = [['order', 'No.'], ['title', 'Title'], ['writers', 'Written by']];
  if (prs) {
    if (list.some(s => s.tunecode)) columns.push(['tunecode', 'PRS tunecode']);
  } else columns.push(['performer', 'Performer (covers)']);
  columns.push(['duration', 'Length']);

  const notes = mine.filter(f => f.level !== 'block').map(f => f.message);
  const un = t => notes.push(`Unverified: ${t}`);
  un(`nobody has checked this sheet against ${society}'s logged-in form. The order and labels come from public pages read on 25 December 2026.`);
  if (prs) {
    notes.push('Log in to PRS and open the Setlist app. Search for each song and pick the one with the right writers.');
    notes.push('Keep the claim reference number PRS gives you when you send it. Without one, PRS won\'t consider the claim.');
    if (r?.scheme === 'prs_overseas') {
      un('the 2-year limit. PRS\'s terms say 2 years for gigs outside the UK, its live royalties page says 3.');
      if (country(c) === 'IE') un('that Ireland can be picked in PRS\'s tool. IMRO is on PRS\'s list of partner societies, so it should be.');
      else if (country(c)) notes.push('PRS only takes gigs from countries where it has a partner society. Check its list.');
      if (country(c) === 'US') notes.push('For US gigs outside the biggest tours, PRS asks for reports by 31 May of the following year.');
    }
    if (r?.scheme === 'prs_festival') un('the 3-year limit. PRS gives it for concert venues and large UK shows, and doesn\'t name festivals. If it was a small one, send this within 12 months.');
    if (r?.scheme === 'unknown') un('the send-by date. We don\'t know which PRS time limit fits this gig, so this is the shorter one, 12 months.');
    if (['equal_bill', 'only_act'].includes(p.billing)) un('which box to tick. PRS is only known to offer headliner or support. Pick the nearest.');
  } else {
    notes.push('IMRO asks you to tick a box saying the details are accurate before you send.');
    un('the exact send-by day. IMRO announces it each time, so check their site.');
    un('IMRO is not known to ask for song lengths. Use them only if the form does.');
    if (country(c) && country(c) !== 'IE') notes.push('Enter this as a performance abroad. IMRO passes it to the local society. It also asks to be told before you travel.');
  }
  for (const w of setWriters(c).filter(x => x.society === society && !validDate(x.effective_start) && validDate(x.joined_on))) {
    un(prs
      ? `${clean(w.name)}'s membership start, taken as ${longDate(effectiveStart(w))} from the day they joined. Check their PRS account.`
      : `that IMRO pays ${clean(w.name)} for gigs from the day they joined, ${longDate(w.joined_on)}. We found no published rule.`);
  }
  if (societiesOf(c).length === 2) {
    un(prs
      ? 'whether this claim also gets the IMRO writers paid. PRS shares a small-gig payment between all the composers of the music played, but doesn\'t say what happens to IMRO writers. Ask PRS.'
      : 'what PRS does with IMRO\'s notice of a gig a PRS member has also reported. PRS\'s terms only say it decides who is paid when two members report one gig. Ask IMRO member services.');
  }
  if (r?.submitted_on) notes.push(`You told us this was sent on ${longDate(r.submitted_on)}.`);

  const sender = index.get(r?.submitter_writer_id);
  return {
    title: `${NAMES[society]} live claim: ${gigTitle(c)}`.replace(/: $/, ''),
    rows, songs: list, notes,
    banner: `Prepared for a person to check and send. It has not been submitted to ${society}.`,
    society, columns, blocks, ready: blocks.length === 0,
    sender: sender?.society === society ? clean(sender.name) : '',
    sendBy: r?.deadline_label ?? '',
  };
}

const EVIDENCE = {
  recording: 'Recording', signed_set_list: 'Signed set list', programme: 'Concert programme',
  poster_or_listing: 'Poster or listing', booking_confirmation: 'Booking confirmation',
  fee_invoice_or_receipt: 'Fee invoice or receipt', photo_or_video: 'Photo or video', other: 'Other',
};

/** Start times and proof, to keep in case a society asks. `contact: true` adds the promoter's details. */
export function evidenceSheet(claim, { contact = false } = {}) {
  const c = claim, p = c.performance ?? {};
  const list = songs(c);
  const began = clockSeconds(p.set_start_local);
  const first = list[0]?.start_in_recording_s;
  const out = list.map(s => {
    const start = s.start_in_recording_s;
    const row = {
      order: s.order, title: sheetTitle(s), start: isTime(start) ? clockLength(Math.floor(start)) : '',
      duration: goodLength(s.duration_s) ? clockLength(s.duration_s) : '', confirmed: confirmed(s),
    };
    if (began !== null && isTime(start) && isTime(first)) {
      const t = (((began + Math.floor(start - first)) % DAY) + DAY) % DAY;
      row.clock = `${pad(Math.floor(t / 3600))}:${pad(Math.floor((t % 3600) / 60))}`;
    }
    return row;
  });
  const columns = [['order', 'No.'], ['title', 'Title'], ['start', 'Start in recording']];
  if (out.some(s => s.clock)) columns.push(['clock', 'Clock time (about)']);
  columns.push(['duration', 'Length']);
  const rows = [
    ['Act', orMissing(c.act?.name)],
    ['Venue', [c.venue?.name, c.venue?.town].map(clean).filter(Boolean).join(', ') || MISSING],
    ['Date of the gig', longDate(p.date) || MISSING],
    ['Set began', clean(p.set_start_local)],
    ['Set ended', clean(p.set_end_local)],
    ['Set length', goodLength(p.set_duration_s) ? clockLength(p.set_duration_s) : ''],
    ['People there', clean(c.box_office?.attendance)],
    ['Promoter', clean(c.promoter?.name)],
    ...(contact ? [['Promoter contact', clean(c.promoter?.contact)]] : []),
    ...(c.evidence ?? []).map(e => [EVIDENCE[e.kind] ?? 'Other', [e.file, e.note].map(clean).filter(Boolean).join(', ') || 'Kept']),
  ].filter(([, x]) => x !== '');
  const notes = ['Neither society is known to ask for start times. Keep this sheet in case one asks for proof.'];
  if (!(c.evidence ?? []).length) notes.push(RULES.no_evidence[1]);
  if (out.some(s => s.clock)) notes.push('A gig that ran past midnight keeps the date it was billed.');
  return {
    title: `Evidence, not part of the claim: ${gigTitle(c)}`.replace(/: $/, ''),
    rows, songs: out, notes,
    banner: 'Kept for the band. It has not been submitted to anyone and is not a claim form.',
    society: null, columns, blocks: [], ready: null, sender: '', sendBy: '',
  };
}

// ---------- exports: each takes what sheet() or evidenceSheet() returned ----------

const DEFAULT_COLUMNS = [['order', 'No.'], ['title', 'Title'], ['writers', 'Written by'], ['duration', 'Length']];

/** Second lock: a song is only named if its row says a person confirmed it. */
const cell = (s, key) => {
  if (s.confirmed === true || ['order', 'duration', 'start', 'clock'].includes(key)) return clean(s[key]);
  return key === 'title' ? `NOT CONFIRMED: song ${clean(s.order)}` : '';
};

function layout(sh) {
  const columns = sh.columns ?? DEFAULT_COLUMNS;
  const blocks = [...(sh.blocks ?? [])];
  if (!blocks.length && sh.ready !== null && sh.songs.some(s => s.confirmed !== true)) blocks.push('Some songs are not confirmed.');
  return {
    title: clean(sh.title),
    banner: clean(sh.banner) || 'Prepared for a person to check and send. It has not been submitted.',
    blocks: blocks.map(clean),
    head: [['Who sends it', sh.sender], ['Send by', sh.sendBy]].filter(([, x]) => !blank(x)).map(([k, x]) => [k, clean(x)]),
    rows: sh.rows.map(([k, x]) => [clean(k), clean(x)]),
    columns: columns.map(([, label]) => label),
    songs: sh.songs.map(s => columns.map(([key]) => cell(s, key))),
    notes: sh.notes.map(clean),
  };
}

export function toText(sh) {
  const d = layout(sh);
  const out = [d.title, d.banner, ''];
  if (d.blocks.length) out.push('NOT READY TO SEND. First:', ...d.blocks.map(b => `- ${b}`), '');
  if (d.head.length) out.push(...d.head.map(([k, x]) => `${k}: ${x}`), '');
  out.push(...d.rows.map(([k, x]) => `${k}: ${x || '(none)'}`), '', 'Songs, in the order played');
  for (const row of d.songs) {
    const rest = row.slice(2).map((x, i) => (x ? `${d.columns[i + 2]}: ${x}` : '')).filter(Boolean);
    out.push(`${row[0]}. ${row[1]}`, ...rest.map(x => `   ${x}`));
  }
  if (d.notes.length) out.push('', 'Notes', ...d.notes.map(n => `- ${n}`));
  return `${out.join('\n')}\n`;
}

/** Every cell is quoted, and one a spreadsheet could run as a formula gets a leading apostrophe. */
const csvCell = x => {
  const s = clean(x);
  return `"${(/^\s*[=+\-@\uff1d\uff0b\uff0d\uff20]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

export function toCSV(sh) {
  const d = layout(sh);
  const lines = [[d.title], [d.banner]];
  if (d.blocks.length) lines.push(['NOT READY TO SEND'], ...d.blocks.map(b => ['Fix first', b]));
  lines.push(...d.head, [], ...d.rows, [], d.columns, ...d.songs, [], ...d.notes.map(n => ['Note', n]));
  return `\ufeff${lines.map(l => l.map(csvCell).join(',')).join('\r\n')}\r\n`; // the mark makes Excel read accents
}

const esc = x => clean(x).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

export function toHTML(sh) {
  const d = layout(sh);
  const pairs = list => list.map(([k, x]) => `<tr><th scope="row">${esc(k)}</th><td>${x === MISSING ? `<strong>${MISSING}</strong>` : esc(x)}</td></tr>`).join('\n');
  const note = n => (n.startsWith('Unverified: ')
    ? `<li class="unverified"><strong>Unverified:</strong> ${esc(n.slice(12))}</li>` : `<li>${esc(n)}</li>`);
  return `<!DOCTYPE html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${esc(d.title)}</title>
<style>
body { font: 14px/1.5 ui-monospace, Menlo, Consolas, monospace; color: #111; background: #fff; max-width: 800px; margin: 24px auto; padding: 0 16px; }
h1 { font-size: 18px; } h2 { font-size: 16px; margin-top: 24px; }
.banner, .blocks { border: 2px solid #111; padding: 8px 12px; margin: 16px 0; }
.banner { font-weight: bold; }
table { border-collapse: collapse; width: 100%; margin: 12px 0; }
th, td { border-bottom: 1px solid #999; padding: 6px 12px 6px 0; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
th[scope=row] { width: 35%; font-weight: normal; }
tr { break-inside: avoid; }
.unverified { border-left: 3px solid #111; padding-left: 8px; margin: 4px 0; }
@media print { body { margin: 0; max-width: none; } thead { display: table-header-group; } }
</style>
</head>
<body>
<p class="banner">${esc(d.banner)}</p>
<h1>${esc(d.title)}</h1>
${d.blocks.length ? `<div class="blocks"><strong>Not ready to send. First:</strong>\n<ul>\n${d.blocks.map(b => `<li>${esc(b)}</li>`).join('\n')}\n</ul></div>` : ''}
${d.head.length ? `<table>\n${pairs(d.head)}\n</table>` : ''}
<h2>The gig</h2>
<table>
${pairs(d.rows)}
</table>
<h2>Songs, in the order played</h2>
<table>
<thead><tr>${d.columns.map(x => `<th scope="col">${esc(x)}</th>`).join('')}</tr></thead>
<tbody>
${d.songs.map(r => `<tr>${r.map(x => `<td>${esc(x)}</td>`).join('')}</tr>`).join('\n')}
</tbody>
</table>
<h2>Notes</h2>
<ul>
${d.notes.map(note).join('\n')}
</ul>
</body>
</html>
`;
}
