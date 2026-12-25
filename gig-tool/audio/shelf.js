// Finished songs, kept while the rest are made, and after the page has gone.
//
// Each shelf has its own folder in the browser's private storage. Workers write a song there under
// a number nothing else uses; only when the file is whole and closed does the shelf's record (one
// row in IndexedDB) name it, with its size and checksum. So a file without a record is a leftover,
// and a file that doesn't match its record is never used.
//
// A page holds a lock named after its folder for as long as it's open: only that page writes to the
// folder or its record, and no other page takes it over or deletes it. No locks, no private storage
// or no IndexedDB: songs last until the page closes.
import { tempRoot, crc32, id3v24 } from './export.js';

const SOUND = 1;      // change this when the same cut would come out sounding different: older songs are then made again
const LOCK = 'gig-tool-temp/', locks = () => globalThis.navigator?.locks;

const table = (mode, job) => new Promise((ok, no) => {
  setTimeout(no, 5000, new Error('The browser’s storage didn’t answer'));
  const r = indexedDB.open('gig-to-album-files', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('shelves', { keyPath: 'temp' });
  r.onerror = () => no(r.error);
  r.onsuccess = () => {
    const db = r.result, fail = e => { db.close(); no(e); };
    try {
      const t = db.transaction('shelves', mode, { durability: 'strict' }), q = job(t.objectStore('shelves'));
      t.oncomplete = () => { db.close(); ok(q.result); }; t.onabort = () => fail(t.error);
    } catch (e) { fail(e); }
  };
});
const rows = async () => (await table('readonly', s => s.getAll())).sort((a, b) => b.at - a.at); // newest first
const row = temp => table('readonly', s => s.get(temp));

// Take a folder's lock: a function that lets go, or null if an open page has it.
const hold = temp => new Promise(ok => {
  locks().request(LOCK + temp, { ifAvailable: true }, l => l ? new Promise(free => ok(free)) : ok(null)).catch(() => ok(null));
});
async function remove(temp) { // the record first, so it never names a file that's gone
  try { await table('readwrite', s => s.delete(temp)); } catch { /* none */ }
  for (let i = 0; i < 10; i++) try { await (await tempRoot(false)).removeEntry(temp, { recursive: true }); return; } catch (e) {
    if (e?.name !== 'NoModificationAllowedError') return;                 // there is none
    await new Promise(r => setTimeout(r, 300));                           // a worker that was just stopped takes a moment to let go of its file
  }
}

/**
 * Delete what no open page is using, except the shelf called `spare`: unless told, the newest one on
 * record. If the records can't be read, only folders more than a day old go (their names start with the time).
 */
export async function clearTemp(spare) {
  try {
    const names = new Set(); let list = null;
    if (locks()) try { list = await rows(); } catch { /* not today */ }
    try { for await (const n of (await tempRoot(false)).keys()) names.add(n); } catch { /* nothing there */ }
    if (!list) { for (const n of names) if (Date.now() - parseInt(n, 10) > 864e5) await remove(n); return; }
    if (spare === undefined) spare = list[0]?.temp;
    for (const r of list) names.add(r.temp);
    for (const n of names) if (n !== spare) {
      const free = await hold(n); if (!free) continue;
      try { if ((await row(n))?.at === list.find(r => r.temp === n)?.at) await remove(n); } catch { /* next time */ } finally { free(); } // unless a page has just finished with it
    }
  } catch { /* nothing to clear */ }
}

/** What tells one recording from another: its name and size, and a few pieces from inside it. */
export async function aboutFile(gig, file) {
  try {
    let c = -1; for (const f of [0.25, 0.5, 0.75]) { const at = Math.floor(file.size * f); c = crc32(new Uint8Array(await file.slice(at, at + 65536).arrayBuffer()), c); }
    return { gig, print: c };
  } catch { return null; }
}

/** An empty shelf. With `about` (aboutFile) its songs can be found again by openShelf after the page has closed. */
export function newShelf(about, found) {
  const temp = found?.temp || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`; let free = found?.free, gone = false, line = Promise.resolve();
  if (!free) { const until = new Promise(r => { free = r; }); locks()?.request(LOCK + temp, () => until).catch(() => {}); }
  const next = job => (line = line.then(job).catch(() => { /* full, or not allowed: the songs still last until the page closes */ }));
  const shelf = {
    temp, about, songs: found?.songs || new Map(), files: found?.files || 0, eq: found?.eq || null,
    get stored() { return [...this.songs.values()].filter(t => t.kept).length; },
    add(key, t) { this.songs.set(key, t); if (t.kept) this.record(); },
    record() {
      if (about && locks()) next(async () => {
        if (gone) return;
        const songs = [...shelf.songs].filter(([, t]) => t.kept && !t.wav).map(([key, { mp3, ...t }]) => [key, t]);
        await table('readwrite', s => s.put({ ...about, temp, sound: SOUND, at: Date.now(), eq: shelf.eq, songs }));
      });
    },
    /** Nothing here will be offered again after the page closes; until then it all still works. */
    forget: () => next(() => table('readwrite', s => s.delete(temp))),
    async release() { gone = true; await line; await remove(temp); free(); },
  };
  return shelf;
}

/** The songs already made from this recording, if an earlier page left any. Any other recording's are deleted. */
export async function openShelf(about) {
  let found = null;
  if (about && locks()) {
    try {
      for (const { temp } of (await rows()).filter(r => r.gig === about.gig && r.print === about.print && r.sound === SOUND)) {
        const free = await hold(temp); if (!free) continue;
        try { found = { temp, free, ...await check(temp, await row(temp)) }; break; } catch { free(); }
      }
    } catch { /* no records */ }
    await clearTemp(found?.temp ?? null);
  }
  const shelf = newShelf(about, found); if (found) shelf.record(); return shelf;
}

// Only files that are exactly what was recorded; anything else in the folder was never finished.
async function check(temp, r) {
  const dir = await (await tempRoot(false)).getDirectoryHandle(temp), songs = new Map(), good = new Set(), extra = [];
  for (const [key, t] of r.songs) try {
    const f = await (await dir.getFileHandle(t.kept.name)).getFile(); if (f.size !== t.kept.bytes) continue;
    let c = -1; for (let o = 0; o < f.size; o += 1 << 20) c = crc32(new Uint8Array(await f.slice(o, o + (1 << 20)).arrayBuffer()), c);
    if (c !== t.kept.crc) continue;
    songs.set(key, { ...t, mp3: new Blob([id3v24(), t.kept.info, f], { type: 'audio/mpeg' }) }); good.add(t.kept.name);
  } catch { /* gone: it's made again */ }
  if (!songs.size) throw new Error('Nothing usable');
  for await (const n of dir.keys()) if (!good.has(n)) extra.push(n);
  for (const n of extra) await dir.removeEntry(n).catch(() => {});
  return { songs, eq: r.eq, files: Math.max(...[...good].map(n => parseInt(n, 10))) };
}

/** The newest songs left by a page that has closed: { gig, songs: how many }, or null. */
export async function leftOver() {
  try {
    const r = (await rows())[0]; if (!r || (await locks().query()).held.some(l => l.name === LOCK + r.temp)) return null;
    return r.songs.length ? { gig: r.gig, songs: r.songs.length } : null;
  } catch { return null; }
}
