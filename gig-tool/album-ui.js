// The album section: cut, level, listen, download.
import { makeAlbum, packAlbum, made } from './audio/album.js'; import { openShelf, aboutFile, clearTemp, leftOver } from './audio/shelf.js'; import { safeName } from './audio/export.js'; import { openRecording } from './audio/decode.js';
import { $, el, mmss, save, working, unsaved } from './ui.js';
let gig = null, album = null, stop = null, urls = [], shelf = null, shelved = null, left = null, offering = false, cuts = '';
// shelf: songs already made for this recording (shelved: the promise of it). left: songs from a page that closed, before their recording is chosen.
$('album').hidden = false;
$('album').append(el('h2', { textContent: 'the album' }), el('p', { textContent: 'Each song cut out, evened up to the same loudness, and ready to play. One tone setting for the whole night, so it still sounds like one gig. Unnamed songs go in as “untitled”. It takes a while, so you can start it now and check the names meanwhile: new names don’t need it made again.' }),
  el('div', { className: 'form' }, field('album-artist', 'artist', 'rad.typo'), field('album-title', 'album title', '')),
  el('label', { className: 'tick' }, el('input', { type: 'checkbox', id: 'album-clap' }), ' keep up to ten seconds of applause after each song'),
  el('div', { className: 'transport' }, el('button', { id: 'album-make', className: 'main', type: 'button', textContent: 'make the album' }), el('button', { id: 'album-stop', type: 'button', textContent: 'stop', hidden: true }), el('button', { id: 'album-mp3', type: 'button', textContent: 'download mp3s', hidden: true }), el('button', { id: 'album-delete', type: 'button', textContent: 'delete stored songs', hidden: true })),
  el('p', { id: 'album-status', className: 'quiet', role: 'status' }), el('ol', { id: 'tracks' }), Object.assign(el('p', { className: 'quiet' }), { innerHTML: 'mp3s are made with <a href="https://lame.sourceforge.net">LAME</a> (lamejs, LGPL).' }));
function field(id, label, value) { return el('label', {}, label, el('input', { type: 'text', id, value })); }
const say = (t, bad) => { $('album-status').textContent = t; $('album-status').className = bad ? 'bad' : 'quiet'; };
const shape = () => JSON.stringify([$('album-clap').checked, gig.songs.map(s => [s.start, s.end])]);
const wipe = () => { $('tracks').replaceChildren(); urls.splice(0).forEach(u => URL.revokeObjectURL(u)); };
const count = n => `${n} ${n === 1 ? 'song' : 'songs'}`, options = () => ({ wav: false, applause: $('album-clap').checked });
function clear() { stop?.abort(); album = null; wipe(); $('album-mp3').hidden = true; $('album-make').textContent = 'make the album'; unsaved.delete('album'); say(''); }
// ── songs kept on this device ─────────────────────────────────
const saving = s => Math.max(0, (s?.savedAt || 0) + 600000 - Date.now());   // a download may still be reading them
const letGo = async s => { if (!s) return; await s.forget(); if (saving(s)) setTimeout(() => s.release(), saving(s)); else await s.release(); };
async function swap(me, before) {
  const was = await before, about = me.file && me.key ? await aboutFile(me.key, me.file) : null;
  if (was?.about && was.about.gig === about?.gig && was.about.print === about.print) return was;
  await letGo(was); return openShelf(about);
}
function offer() {   // say what is here already
  $('album-delete').hidden = !!stop || !(shelf?.stored || left); if (stop || album) return;
  if (!gig.src) { if (left?.gig === gig.key) say(`${count(left.songs)} made last time ${left.songs === 1 ? 'is' : 'are'} kept on this device. Choose the recording again, at the top of the page, to carry on.`); return; }
  if (!shelf?.songs.size || !offering) return; let n = 0; try { n = made(gig.rec, titles(), options(), shelf); } catch { /* the list can’t be cut as it is */ }
  const all = gig.songs.length; say(!n ? '' : n === all ? `${all === 1 ? 'The song is' : `All ${all} songs are`} already made: press “make the album” to get ${all === 1 ? 'it' : 'them'}.` : `${n} of ${all} songs ${n === 1 ? 'is' : 'are'} already made: press “make the album” and only the rest are made.`);
}
addEventListener('gig', e => {
  const me = gig = e.detail; clear(); shelf = null; offering = true; gig.album ||= { title: gig.example ? 'example gig' : gig.name }; $('album-title').value = gig.album.title; if (gig.album.artist != null) $('album-artist').value = gig.album.artist; if (gig.album.applause != null) $('album-clap').checked = gig.album.applause;
  const mine = shelved = swap(me, shelved); mine.then(async s => { const l = me.src && me.file ? null : await leftOver(); if (gig !== me || shelved !== mine) return; shelf = s; left = l; offer(); }); $('album-delete').hidden = true;
});
let sure = 0;
$('album-delete').onclick = async () => {
  const b = $('album-delete'), me = gig, old = shelf, calm = () => { clearTimeout(sure); sure = 0; b.textContent = 'delete stored songs'; };
  if (!sure && !old?.safe) { b.textContent = 'press again to delete them'; sure = setTimeout(calm, 5000); return; }
  calm(); clear(); const wait = saving(old); shelf = left = null; $('album-make').disabled = true; b.hidden = true;
  const mine = shelved = (async () => { await letGo(old); await clearTemp(null); return openShelf(old?.about); })(), s = await mine; $('album-make').disabled = false;
  if (gig !== me || shelved !== mine) return; shelf = s; if (document.activeElement === document.body) $('album-make').focus({ preventScroll: true });
  say(wait ? 'The stored songs will be deleted in ten minutes, once the download is finished with them, or when this page is next opened.' : 'Stored songs deleted.');
};
for (const [id, k] of [['album-title', 'title'], ['album-artist', 'artist']]) $(id).oninput = () => { if (gig) { gig.album[k] = $(id).value; dispatchEvent(new Event('keep')); } };
function changed() {
  if (stop) return; if (!album) return offer(); const same = shape() === cuts;
  $('album-mp3').hidden = !same; $('album-make').textContent = same ? 'make the album' : 'update the album';
  if (same) names(); else say('The cuts have changed since this album was made. Update it: only the changed songs are made again.');
}
addEventListener('setlist', e => { if (gig === e.detail) changed(); }); $('album-clap').onchange = () => { if (!gig) return; gig.album.applause = $('album-clap').checked; dispatchEvent(new Event('keep')); changed(); };
const titles = () => { let u = 0; return gig.songs.map(s => ({ title: s.title || `untitled ${++u}`, start: s.start, end: s.end })); };
const names = () => { const t = titles(); for (const li of $('tracks').children) if (t[li.value - 1]) li.querySelector('b').textContent = t[li.value - 1].title; };
const make = (shelf, onTrack, onProgress) => {
  const day = gig.recordedAt ? new Date(gig.recordedAt) : null;
  return makeAlbum(gig.rec, titles(), { artist: $('album-artist').value.trim(), album: $('album-title').value.trim(), year: (day || new Date()).getFullYear() }, { ...options(), signal: stop?.signal, shelf, onTrack, onProgress });
};
$('album-stop').onclick = () => stop?.abort();
$('album-make').onclick = async () => {
  if (!gig?.songs.length) return say(gig ? 'There are no songs in the list. Add one above first.' : 'Drop in a recording first.', true);
  if (!gig.src) return say('Choose the recording again first, at the top of the page.', true);
  const me = gig, mine = stop = new AbortController(), t0 = performance.now(), want = shape(), here = () => gig === me;
  wipe(); album = null; $('album-make').disabled = true; $('album-stop').hidden = false; $('album-stop').focus({ preventScroll: true }); $('album-mp3').hidden = $('album-delete').hidden = true; offering = false; say('Making the album…');
  let done = 0, had = 0;
  try {
    await working('making', async () => {
      me.rec ||= await openRecording(new File([await (await fetch(me.src)).blob()], 'example.mp3')); const from = await shelved, shown = []; mine.signal.throwIfAborted(); from.safe = false; had = made(me.rec, titles(), options(), from);
      const a = await make(from, t => { if (!here()) return; done++; shown[t.n - 1] = t; tracks(shown); names(); }, p => {
        const sec = (performance.now() - t0) / 1000, left = p.done > 0.12 && sec > 10 ? Math.ceil(sec * (1 - p.done) / p.done / 60) : 0;
        if (here() && !mine.signal.aborted) say(`Making the album: ${Math.round(p.done * 100)}%, ${done} of ${me.songs.length} songs done${left ? `, about ${left} ${left === 1 ? 'minute' : 'minutes'} left` : ''}. Keep this page open.`);
      }); if (!here()) throw Error('another recording was opened'); album = a;
    });
    cuts = want; unsaved.add('album'); $('album-mp3').hidden = false; const n = album.tracks.length; say(had === n ? `${count(n)} ready, made earlier.` : `${count(n)} ready in ${mmss((performance.now() - t0) / 1000)}${had ? `, ${had} of them made earlier` : ''}.`);
  } catch (e) {
    const on = done ? ` ${done} ${done === 1 ? 'song is' : 'songs are'} done and kept: press “make the album” to carry on.` : '';
    if (here()) say(mine.signal.aborted ? `Stopped.${on}` : `Couldn’t make the album: ${e.message}${/[.!?]$/.test(e.message) ? '' : '.'}${on}`, !mine.signal.aborted);
  }
  const at = document.activeElement === $('album-stop') || document.activeElement === document.body; if (stop === mine) stop = null; $('album-make').disabled = false; $('album-stop').hidden = true;
  if (at && here()) (album ? $('album-mp3') : $('album-make')).focus({ preventScroll: true }); if (here()) { shelf ||= await shelved; changed(); offer(); }
};
function tracks(list) {
  const have = new Set([...$('tracks').children].map(li => +li.value));
  for (const t of list) if (t && !have.has(t.n)) {
    const u = URL.createObjectURL(t.mp3 instanceof Blob ? t.mp3 : new Blob([t.mp3], { type: 'audio/mpeg' })); urls.push(u);
    const li = el('li', { value: t.n }, el('b', { textContent: t.title }), el('audio', { controls: true, preload: 'none', src: u }), ...(t.notes?.length ? [el('small', { textContent: t.notes.join(' ') })] : []));
    $('tracks').insertBefore(li, [...$('tracks').children].find(x => x.value > t.n) || null);
  }
}
$('album-mp3').onclick = async () => {
  const b = $('album-mp3'), me = gig, from = shelf, day = me.recordedAt ? new Date(me.recordedAt) : null; b.disabled = $('album-make').disabled = $('album-delete').disabled = true;
  try {
    say('Packing…'); const now = await make(from), { artist, album: name } = now.meta;       // the same sound, under the names as they are now
    const z = await packAlbum(now, { formats: ['mp3'], sourceName: me.file?.name, startedAt: day, date: day?.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).toLowerCase(), onProgress: p => say(`Packing… ${Math.round(p * 100)}%`) });
    from.savedAt = Date.now(); const said = await save(`${safeName([artist, name].filter(Boolean).join(' - '), 'live album')}.zip`, z); if (gig === me) { say(`${said} ${Math.round(z.size / 1e6)} MB.`); unsaved.delete('album'); } from.safe = true; from.forget();   // saved: not offered again. The players above still work until the page closes
  } catch (e) { if (gig === me) say(`Couldn’t save it: ${e.message}`, true); }
  b.disabled = $('album-make').disabled = $('album-delete').disabled = false;
};
clearTemp();   // leftovers from a page that was closed halfway
