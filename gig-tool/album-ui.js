// The album section: cut, level, listen, download.
import { makeAlbum, packAlbum } from './audio/album.js'; import { openRecording } from './audio/decode.js';
import { $, el, mmss, save } from './ui.js';
let gig = null, album = null, stop = null, urls = [];
$('album').hidden = false;
$('album').append(el('h2', { textContent: 'the album' }), el('p', { textContent: 'Each song cut out, evened up to the same loudness, and ready to play. One tone setting for the whole night, so it still sounds like one gig. Unnamed songs go in as “untitled”. Allow about three minutes for each quarter of an hour of gig.' }),
  el('div', { className: 'form' }, field('album-artist', 'artist', 'rad.typo'), field('album-title', 'album title', '')),
  el('label', { className: 'tick' }, el('input', { type: 'checkbox', id: 'album-clap' }), ' keep up to ten seconds of applause after each song'),
  el('div', { className: 'transport' }, el('button', { id: 'album-make', className: 'main', type: 'button', textContent: 'make the album' }), el('button', { id: 'album-stop', type: 'button', textContent: 'stop', hidden: true }), el('button', { id: 'album-mp3', type: 'button', textContent: 'download mp3s', hidden: true })),
  el('p', { id: 'album-status', className: 'quiet', role: 'status' }), el('ol', { id: 'tracks' }), Object.assign(el('p', { className: 'quiet' }), { innerHTML: 'mp3s are made with <a href="https://lame.sourceforge.net">LAME</a> (lamejs, LGPL).' }));
function field(id, label, value) { return el('label', {}, label, el('input', { type: 'text', id, value })); }
const say = (t, bad) => { $('album-status').textContent = t; $('album-status').className = bad ? 'bad' : 'quiet'; };
function clear() { stop?.abort(); album?.release?.(); album = null; urls.splice(0).forEach(u => URL.revokeObjectURL(u)); $('tracks').replaceChildren(); $('album-mp3').hidden = true; say(''); }
addEventListener('gig', e => { gig = e.detail; clear(); $('album-title').value = gig.example ? 'example gig' : gig.name; });
addEventListener('setlist', e => { gig = e.detail; if (album) say('The set list has changed since this album was made. Make it again to match.'); });
$('album-stop').onclick = () => stop?.abort();
$('album-make').onclick = async () => {
  if (!gig?.songs.length) return say('Drop in a recording first.', true); clear(); stop = new AbortController(); const me = gig, t0 = performance.now();
  $('album-make').disabled = true; $('album-stop').hidden = false;
  try {
    me.rec ||= await openRecording(new File([await (await fetch(me.src)).blob()], 'example.mp3'));
    let u = 0; const songs = me.songs.map(s => ({ title: s.title || `untitled ${++u}`, start: s.start, end: s.end })), shown = [];
    album?.release?.(); album = await makeAlbum(me.rec, songs, { artist: $('album-artist').value.trim(), album: $('album-title').value.trim(), year: new Date().getFullYear() }, {
      wav: false, applause: $('album-clap').checked, signal: stop.signal,
      onProgress: p => say(`Making the album: ${Math.round(p.done * 100)}%${p.title ? ` (${p.title})` : ''}`), onTrack: t => { shown[t.n - 1] = t; tracks(shown); },
    });
    say(`${album.tracks.length} songs ready in ${mmss((performance.now() - t0) / 1000)}.`); $('album-mp3').hidden = false;
  } catch (e) { album = null; say(stop.signal.aborted ? 'Stopped.' : `Couldn’t make the album: ${e.message}`, !stop.signal.aborted); }
  $('album-make').disabled = false; $('album-stop').hidden = true;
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
  try { say('Packing…'); const z = await packAlbum(album, { formats: ['mp3'], sourceName: gig.file?.name }); say(await save(`${[album.meta.artist, album.meta.album].filter(Boolean).join(' - ') || 'live album'}.zip`, z)); }
  catch (e) { say(`Couldn’t save it: ${e.message}`, true); }
};
