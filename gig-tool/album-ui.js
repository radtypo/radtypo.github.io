// The album section: cut, level, listen, download.
import { makeAlbum, packAlbum, newShelf } from './audio/album.js'; import { safeName, clearTemp } from './audio/export.js'; import { openRecording } from './audio/decode.js';
import { $, el, mmss, save, working, unsaved } from './ui.js';
let gig = null, album = null, stop = null, urls = [], shelf = null, cuts = '', savedAt = 0;   // shelf: songs already made for this recording
$('album').hidden = false;
$('album').append(el('h2', { textContent: 'the album' }), el('p', { textContent: 'Each song cut out, evened up to the same loudness, and ready to play. One tone setting for the whole night, so it still sounds like one gig. Unnamed songs go in as “untitled”. It takes a while, so you can start it now and check the names meanwhile: new names don’t need it made again.' }),
  el('div', { className: 'form' }, field('album-artist', 'artist', 'rad.typo'), field('album-title', 'album title', '')),
  el('label', { className: 'tick' }, el('input', { type: 'checkbox', id: 'album-clap' }), ' keep up to ten seconds of applause after each song'),
  el('div', { className: 'transport' }, el('button', { id: 'album-make', className: 'main', type: 'button', textContent: 'make the album' }), el('button', { id: 'album-stop', type: 'button', textContent: 'stop', hidden: true }), el('button', { id: 'album-mp3', type: 'button', textContent: 'download mp3s', hidden: true })),
  el('p', { id: 'album-status', className: 'quiet', role: 'status' }), el('ol', { id: 'tracks' }), Object.assign(el('p', { className: 'quiet' }), { innerHTML: 'mp3s are made with <a href="https://lame.sourceforge.net">LAME</a> (lamejs, LGPL).' }));
function field(id, label, value) { return el('label', {}, label, el('input', { type: 'text', id, value })); }
const say = (t, bad) => { $('album-status').textContent = t; $('album-status').className = bad ? 'bad' : 'quiet'; };
const shape = () => JSON.stringify([$('album-clap').checked, gig.songs.map(s => [s.start, s.end])]);
const wipe = () => { $('tracks').replaceChildren(); urls.splice(0).forEach(u => URL.revokeObjectURL(u)); };
function clear() {
  stop?.abort(); album = null; wipe(); $('album-mp3').hidden = true; $('album-make').textContent = 'make the album'; unsaved.delete('album'); say('');
  const old = shelf; shelf = null; if (old) setTimeout(() => old.release(), Math.max(0, savedAt + 600000 - Date.now()));   // a download may still be reading them
}
addEventListener('gig', e => { gig = e.detail; clear(); gig.album ||= { title: gig.example ? 'example gig' : gig.name }; $('album-title').value = gig.album.title; if (gig.album.artist != null) $('album-artist').value = gig.album.artist; });
for (const [id, k] of [['album-title', 'title'], ['album-artist', 'artist']]) $(id).oninput = () => { if (gig) { gig.album[k] = $(id).value; dispatchEvent(new Event('keep')); } };
function changed() {
  if (stop || !album) return; const same = shape() === cuts;
  $('album-mp3').hidden = !same; $('album-make').textContent = same ? 'make the album' : 'update the album';
  if (same) names(); else say('The cuts have changed since this album was made. Update it: only the changed songs are made again.');
}
addEventListener('setlist', e => { if (gig === e.detail) changed(); }); $('album-clap').onchange = () => changed();
const titles = () => { let u = 0; return gig.songs.map(s => ({ title: s.title || `untitled ${++u}`, start: s.start, end: s.end })); };
const names = () => { const t = titles(); for (const li of $('tracks').children) if (t[li.value - 1]) li.querySelector('b').textContent = t[li.value - 1].title; };
const make = (onTrack, onProgress) => {
  const day = gig.recordedAt ? new Date(gig.recordedAt) : null;
  return makeAlbum(gig.rec, titles(), { artist: $('album-artist').value.trim(), album: $('album-title').value.trim(), year: (day || new Date()).getFullYear() }, { wav: false, applause: $('album-clap').checked, signal: stop?.signal, shelf, onTrack, onProgress });
};
$('album-stop').onclick = () => stop?.abort();
$('album-make').onclick = async () => {
  if (!gig?.songs.length) return say(gig ? 'There are no songs in the list. Add one above first.' : 'Drop in a recording first.', true);
  if (!gig.src) return say('Choose the recording again first, at the top of the page.', true);
  const me = gig, mine = stop = new AbortController(), t0 = performance.now(), want = shape(), here = () => gig === me;
  wipe(); album = null; $('album-make').disabled = true; $('album-stop').hidden = false; $('album-stop').focus({ preventScroll: true }); $('album-mp3').hidden = true; say('Making the album…');
  let done = 0;
  try {
    await working('making', async () => {
      me.rec ||= await openRecording(new File([await (await fetch(me.src)).blob()], 'example.mp3')); shelf ||= newShelf(); const shown = [];
      album = await make(t => { if (!here()) return; done++; shown[t.n - 1] = t; tracks(shown); names(); }, p => {
        const sec = (performance.now() - t0) / 1000, left = p.done > 0.12 && sec > 10 ? Math.ceil(sec * (1 - p.done) / p.done / 60) : 0;
        if (here() && !mine.signal.aborted) say(`Making the album: ${Math.round(p.done * 100)}%, ${done} of ${me.songs.length} songs done${left ? `, about ${left} ${left === 1 ? 'minute' : 'minutes'} left` : ''}. Keep this page open.`);
      });
    });
    cuts = want; unsaved.add('album'); $('album-mp3').hidden = false; say(`${album.tracks.length} ${album.tracks.length === 1 ? 'song' : 'songs'} ready in ${mmss((performance.now() - t0) / 1000)}.`);
  } catch (e) {
    const on = done ? ` ${done} ${done === 1 ? 'song is' : 'songs are'} done and kept: press “make the album” to carry on.` : '';
    if (here()) say(mine.signal.aborted ? `Stopped.${on}` : `Couldn’t make the album: ${e.message}${/[.!?]$/.test(e.message) ? '' : '.'}${on}`, !mine.signal.aborted);
  }
  const at = document.activeElement === $('album-stop') || document.activeElement === document.body; if (stop === mine) stop = null; $('album-make').disabled = false; $('album-stop').hidden = true;
  if (at && here()) (album ? $('album-mp3') : $('album-make')).focus({ preventScroll: true }); changed();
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
  const b = $('album-mp3'), me = gig, day = me.recordedAt ? new Date(me.recordedAt) : null; b.disabled = $('album-make').disabled = true;
  try {
    say('Packing…'); const now = await make(), { artist, album: name } = now.meta;       // the same sound, under the names as they are now
    const z = await packAlbum(now, { formats: ['mp3'], sourceName: me.file?.name, startedAt: day, date: day?.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).toLowerCase(), onProgress: p => say(`Packing… ${Math.round(p * 100)}%`) });
    savedAt = Date.now(); const said = await save(`${safeName([artist, name].filter(Boolean).join(' - '), 'live album')}.zip`, z); if (gig === me) { say(`${said} ${Math.round(z.size / 1e6)} MB.`); unsaved.delete('album'); }
  } catch (e) { if (gig === me) say(`Couldn’t save it: ${e.message}`, true); }
  b.disabled = $('album-make').disabled = false;
};
clearTemp();   // leftovers from a page that was closed halfway
