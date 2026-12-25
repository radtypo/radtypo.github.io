// The claim section: a form a band member fills once, checks as they go, and a sheet to copy. It never sends anything.
import * as C from './claim/claim.js'; import { $, el, mmss, save, redraw } from './ui.js';
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, today = () => iso(new Date());
const KEY = 'gta_claim'; let gig = null, own = {};       // own: answers about single songs, by title
let F = { act: 'rad.typo', writers: [{ name: '', society: 'PRS', joined_on: '' }], registered: { PRS: 'unknown', IMRO: 'unknown' } };
try { F = { ...F, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch {}
const blank = () => ({ date: '', venue: '', address: '', town: '', postcode: '', country: 'NI', kind: 'unknown', billing: 'unknown', ticketed: '', own_licence: '', true: false, sender: {}, told: {} });
let N = blank(), typed = {}, waiting = false;       // N: this gig. typed: filled in while the next one is being heard
const keep = (obj, k) => { if (obj === N) typed[k] = obj[k]; if (gig && !waiting) { gig.claim = { N, own }; dispatchEvent(new Event('keep')); } try { localStorage.setItem(KEY, JSON.stringify(F)); } catch {} };
const field = (label, node, wide) => el('label', { className: wide ? 'wide' : '' }, label, node);
const text = (id, obj, k, type = 'text') => { const i = el('input', { type, id, value: obj[k] ?? '' }); i.oninput = () => { obj[k] = i.value; keep(obj, k); show(); }; return i; };
const pick = (id, obj, k, opts, after) => { const s = el('select', { id }); s.append(...opts.map(([v, t]) => new Option(t, v))); s.value = obj[k] ?? ''; s.onchange = () => { obj[k] = s.value; keep(obj, k); after?.(); show(); }; return s; };
const YN = [['unknown', 'not sure'], ['yes', 'yes, all of them'], ['no', 'no, not all']];

$('claim').hidden = false;
$('claim').append(el('h2', { textContent: 'the royalty claim' }),
  el('p', { textContent: 'This fills in what PRS and IMRO ask for, from the songs you marked “looks right”. You check it and send it yourself: nothing here is ever sent. PRS’s rules were checked on its website on 25 december 2026; IMRO’s come from search results only. Nobody has seen either logged-in form, so compare the first one with the real thing.' }),
  el('div', { id: 'claim-form' }), el('div', { id: 'claim-songs' }), el('h3', { textContent: 'before you send it' }), el('ul', { id: 'claim-checks' }), el('div', { id: 'claim-sheets' }));
function form() {
  const day = gig?.recordedAt ? new Date(gig.recordedAt) : null;
  const w = el('div', { id: 'writers' }), draw = () => redraw(w, () => w.replaceChildren(...F.writers.map((r, i) => el('div', { className: 'form writer' },
    field('songwriter’s name, as registered', text(`w-name-${i}`, r, 'name')), field('society', pick(`w-soc-${i}`, r, 'society', [['PRS', 'PRS'], ['IMRO', 'IMRO'], ['OTHER', 'another society'], ['NONE', 'none'], ['UNKNOWN', 'not sure']])),
    field('date they joined', text(`w-date-${i}`, r, 'joined_on', 'date')), el('button', { type: 'button', textContent: 'remove', ariaLabel: `remove writer ${i + 1}`, onclick: () => { F.writers.splice(i, 1); keep(); draw(); songs(); show(); } }))),
    el('button', { type: 'button', textContent: 'add a songwriter', onclick: () => { F.writers.push({ name: '', society: 'PRS', joined_on: '' }); keep(); draw(); songs(); show(); $(`w-name-${F.writers.length - 1}`).focus(); } })));
  draw();
  $('claim-form').replaceChildren(el('div', { className: 'form' },
    el('div', {}, field('date of the gig', text('c-date', N, 'date', 'date')), ...(day ? [el('button', { type: 'button', textContent: `use ${day.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }).toLowerCase()}, from the recording`, onclick: () => { N.date = $('c-date').value = iso(day); keep(N, 'date'); show(); } })] : [])), field('act, as billed', text('c-act', F, 'act')),
    field('venue', text('c-venue', N, 'venue')), field('street address', text('c-address', N, 'address')), field('town or city', text('c-town', N, 'town')), field('postcode', text('c-postcode', N, 'postcode')),
    field('where', pick('c-country', N, 'country', [['NI', 'Northern Ireland'], ['GB', 'England, Scotland or Wales'], ['IE', 'Republic of Ireland']])),
    field('kind of place', pick('c-kind', N, 'kind', [['unknown', 'not sure'], ['pub_club_small_venue', 'pub, club or small venue'], ['concert_venue', 'concert venue'], ['festival', 'festival'], ['other', 'something else']])),
    field('you were', pick('c-billing', N, 'billing', [['unknown', 'not sure'], ['headline', 'the headliner'], ['support', 'a support act'], ['equal_bill', 'on an equal bill'], ['only_act', 'the only act']])),
    field('did people pay to get in', pick('c-ticketed', N, 'ticketed', [['', 'not sure'], ['yes', 'yes'], ['no', 'no']])),
    field('did you take your live rights back from PRS for this gig?', pick('c-own', N, 'own_licence', [['', 'not sure'], ['no', 'no, the usual'], ['yes', 'yes']]))),
    el('h3', { textContent: 'who wrote the songs' }), w,
    el('div', { className: 'form' }, field('are your own songs registered with PRS?', pick('c-reg-prs', F.registered, 'PRS', YN)), field('and with IMRO?', pick('c-reg-imro', F.registered, 'IMRO', YN))));
}
function songs() {
  const list = (gig?.songs || []).filter(s => s.title), box = $('claim-songs'), open = box.querySelector('details')?.open;
  if (!list.length) return box.replaceChildren();
  redraw(box, () => box.replaceChildren(el('details', { open: !!open }, el('summary', { textContent: 'covers, or songs not written by everyone above' }), ...[...new Set(list.map(s => s.title))].map((t, n) => {
    const o = own[t] ||= { kind: 'own', composer_text: '', original_performer: '', not: [] };
    const row = el('fieldset', {}, el('legend', { textContent: t }), pick(`s-kind-${n}`, o, 'kind', [['own', 'our own song'], ['cover', 'a cover'], ['traditional', 'traditional'], ['improvised', 'improvised']], songs));
    if (o.kind === 'cover') row.append(field('who wrote it', text(`s-comp-${n}`, o, 'composer_text')), field('who recorded it first', text(`s-perf-${n}`, o, 'original_performer')));
    if (o.kind === 'own' && F.writers.length > 1) for (const [i, w] of F.writers.entries()) row.append(el('label', { className: 'tick' }, el('input', { type: 'checkbox', id: `s-w-${n}-${i}`, checked: !o.not.includes(i), onchange: e => { o.not = o.not.filter(x => x !== i); if (!e.target.checked) o.not.push(i); keep(own); show(); } }), w.name || `writer ${i + 1}`));
    return row;
  }))));
}
function build() {
  const c = C.emptyClaim(), yn = v => v === 'yes' ? true : v === 'no' ? false : null;
  Object.assign(c.performance, { date: N.date, date_source: N.date ? 'person' : 'unknown', kind: N.kind, billing: N.billing, ticketed: yn(N.ticketed), own_licence: yn(N.own_licence) });
  c.venue = { name: N.venue.trim(), address: N.address.trim() || null, town: N.town.trim() || null, postcode: N.postcode.trim().toUpperCase() || null, country: N.country, confirmed_by_person: !!N.venue.trim() };
  c.act.name = F.act.trim(); c.writers = F.writers.map((w, i) => ({ id: 'w' + i, name: w.name.trim(), society: w.society, joined_on: w.joined_on || null, effective_start: null }));
  c.routes = ['PRS', 'IMRO'].filter(x => c.writers.some(w => w.society === x)).map(x => { const m = c.writers.filter(w => w.society === x); return { society: x, scheme: 'unknown', submitter_writer_id: m.find(w => w.id === N.sender[x])?.id || (m.length === 1 ? m[0].id : null), already_reported: N.told[x] || 'unknown' }; });
  const out = C.fromSetList(c, (gig?.songs || []).map(s => { const o = own[s.title] || { kind: 'own', not: [] }, mine = o.kind === 'own'; return { title: s.title, start: s.start, end: s.end, sure: !!s.sure, confirmed: !!s.ok, kind: s.title ? o.kind : 'unknown', ...(mine ? { writer_ids: c.writers.map(w => w.id).filter((_, i) => !o.not.includes(i)), registered: { ...F.registered } } : { composer_text: o.composer_text || null, original_performer: o.original_performer || null }) }; }));
  out.evidence = [{ kind: 'recording', file: gig?.file?.name || null, note: null, named_by_society: false }];
  out.declaration = { confirmed_true: N.true, confirmed_by: null, confirmed_at: null }; return out;
}
function show() {
  if (!gig) return; const c = build(), d = today(), all = C.check(c, d), rank = { block: 0, warn: 1, info: 2 }, word = { block: 'fix', warn: 'check', info: 'note' };
  const seen = new Map(); for (const r of all) { const k = r.level + r.message; seen.has(k) ? seen.get(k).to.add(r.route) : seen.set(k, { ...r, to: new Set([r.route]) }); }
  const rows = [...seen.values()].sort((a, b) => rank[a.level] - rank[b.level]);
  $('claim-checks').replaceChildren(...rows.map(r => el('li', { className: r.level }, el('b', { textContent: word[r.level] + ' ' }), r.message + (r.to.size === 1 && [...r.to][0] ? ` (${[...r.to][0]})` : ''))), ...(rows.length ? [] : [el('li', { textContent: 'Nothing left to fix.' })]));
  for (const r of c.routes) N.sender[r.society] = r.submitter_writer_id || '';
  redraw($('claim-sheets'), () => $('claim-sheets').replaceChildren(...C.routes(c, d).map(r => {
    const sh = C.sheet(c, r.society, d), status = el('span', { className: 'quiet', role: 'status' }), name = `${r.society} claim ${N.date || 'draft'}`;
    const out = (label, fn) => el('button', { type: 'button', textContent: label, disabled: !sh.ready, onclick: async e => { try { status.textContent = await fn(e) || ''; } catch (x) { status.textContent = `Couldn’t do that: ${x.message}`; } } });
    return el('div', { className: 'sheet' }, el('h3', { textContent: sh.title }), el('p', { className: 'quiet', textContent: sh.ready ? 'Ready for you to check, then type into their form.' : 'A draft. It can be copied once everything marked “fix” is done.' }),
      el('div', { className: 'form' }, field('who sends it', pick(`c-send-${r.society}`, N.sender, r.society, [['', 'choose'], ...c.writers.filter(w => w.society === r.society).map(w => [w.id, w.name || 'unnamed writer'])])), field(`has anyone already told ${r.society}?`, pick(`c-told-${r.society}`, N.told, r.society, [['', 'not sure'], ['no', 'no'], ['yes', 'yes']]))),
      el('div', { className: 'scroll' }, el('table', {}, ...sh.rows.filter(x => x[1]).map(([a, b]) => el('tr', {}, el('th', { textContent: a }), el('td', { textContent: b }))))),
      el('div', { className: 'scroll' }, el('table', {}, el('tr', {}, ...['', 'title', 'writers', 'length'].map(x => el('th', { textContent: x }))), ...sh.songs.map(s => el('tr', {}, el('td', { textContent: s.order }), el('td', { textContent: s.title }), el('td', { textContent: Array.isArray(s.writers) ? s.writers.join(', ') : s.writers || '' }), el('td', { textContent: typeof s.duration === 'number' ? mmss(s.duration) : s.duration || '' }))))),
      el('div', { className: 'transport' }, out('copy it', async () => { await navigator.clipboard.writeText(C.toText(sh)); return 'Copied.'; }), out('save a printable sheet', () => save(name + '.html', new Blob([C.toHTML(sh)], { type: 'text/html' }))), out('save as csv', () => save(name + '.csv', new Blob([C.toCSV(sh)], { type: 'text/csv' }))), status));
  }), el('label', { className: 'tick' }, el('input', { type: 'checkbox', id: 'c-true', checked: N.true, onchange: e => { N.true = e.target.checked; keep(own); show(); } }), 'I was there or checked the recording, and these songs were played.')));
}
const listed = () => JSON.stringify(gig.songs.map(s => [s.title, s.start, s.end, s.ok]));
let last = ''; addEventListener('gig', e => {
  gig = e.detail; own = gig.claim?.own || {}; N = { ...blank(), ...gig.claim?.N, ...typed }; if (gig.claim?.N && !Object.keys(typed).length) N.true = !!gig.claim.N.true; else N.true = false;
  if (!gig.example) typed = {}; waiting = false; last = listed(); form(); songs(); show(); });
addEventListener('took', () => { waiting = false; });
addEventListener('taking', () => { if (!gig?.example) typed = {}; waiting = true; });
addEventListener('setlist', e => { if (gig !== e.detail) return; const k = listed(); if (last && k !== last) N.true = false; last = k; songs(); show(); });
form();
