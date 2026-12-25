// node browser-keep.test.mjs [name...] : finished songs outlive the page. Drives the whole page with example.mp3 and short made-up songs.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, statSync, mkdirSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join, extname } from 'node:path';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || '/opt/node22/lib/node_modules/playwright');
const root = fileURLToPath(new URL('../../', import.meta.url)), work = mkdtempSync(join(process.env.GIG_TMP || tmpdir(), 'gig-keep-')), only = process.argv.slice(2);
const types = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json' };
const srv = createServer(async (q, r) => { try { const p = decodeURIComponent(new URL(q.url, 'http://x').pathname); const b = await readFile(join(root, p === '/' ? 'index.html' : p)); r.setHeader('content-type', types[extname(p === '/' ? '.html' : p)] || (p === '/' ? 'text/html' : 'application/octet-stream')); r.end(b); } catch { r.statusCode = 404; r.end(); } });
await new Promise(r => srv.listen(0, r)); const url = `http://localhost:${srv.address().port}/`, GIG = join(root, 'example.mp3'), size = statSync(GIG).size;
let bad = 0; const ok = (what, pass, info = '') => { console.log(pass ? 'ok  ' : 'FAIL', what, info); if (!pass) bad++; };
const SONGS = [[20, 65, 'one'], [70, 100, 'two'], [300, 340, 'three'], [620, 665, 'four'], [900, 930, 'five']];
const list = (name, bytes) => JSON.stringify([{ key: `${name}|${bytes}`, name: name.replace(/\.\w+$/, ''), duration: 1038.39, raw: [], songs: SONGS.map(([start, end, title]) => ({ song: null, guess: null, others: [], start, end, title, ok: true })) }]);
// The page asks before it closes with work in hand; a phone that kills the tab doesn't, so neither do these.
async function browser(dir, seed = list('example.mp3', size)) {
  const c = await chromium.launchPersistentContext(dir || mkdtempSync(join(work, 'p-')), { acceptDownloads: true, viewport: { width: 390, height: 844 } });
  await c.addInitScript(s => { if (!localStorage.gta_gigs) localStorage.gta_gigs = s; Object.defineProperty(navigator, 'hardwareConcurrency', { value: 3 }); }, seed); // two workers
  return c;
}
const page = async c => { const p = await c.newPage(); p.errors = []; p.on('pageerror', e => p.errors.push(e.message)); await p.goto(url); await p.waitForFunction(() => /is back|Shown below/.test(document.getElementById('status').textContent) && document.querySelectorAll('#list li').length); return p; };
const said = p => p.textContent('#album-status'), until = (p, re, timeout = 240000) => p.waitForFunction(r => new RegExp(r).test(document.getElementById('album-status').textContent), re.source, { timeout, polling: 50 });
const choose = async (p, f = GIG) => { await p.setInputFiles('#file', f); await p.waitForFunction(() => /set list is back as you left it|Took|Couldn/.test(document.getElementById('status').textContent), null, { timeout: 300000 }); await p.waitForTimeout(700); };
const make = p => p.click('#album-make');
async function zip(p, name) { const d = p.waitForEvent('download'); await p.click('#album-mp3'); const f = join(work, `${name}.zip`), o = join(work, name); await (await d).saveAs(f); await until(p, /Saved/); execFileSync('unzip', ['-qo', f, '-d', o]); return hashes(o); }
const hashes = o => execFileSync('find', [o, '-type', 'f']).toString().trim().split('\n').sort().map(f => f.slice(o.length) + ' ' + createHash('sha256').update(readFileSync(f)).digest('hex')).join('\n');
const disk = p => p.evaluate(async () => { const o = []; try { const r = await (await navigator.storage.getDirectory()).getDirectoryHandle('gig-tool-temp'); for await (const [n, d] of r.entries()) for await (const [m, f] of d.entries()) o.push(`${n}/${m}:${(await f.getFile()).size}`); } catch {} return o.sort(); });
const records = p => p.evaluate(() => new Promise(ok => { const r = indexedDB.open('gig-to-album-files', 1); r.onupgradeneeded = () => r.result.createObjectStore('shelves', { keyPath: 'temp' }); r.onsuccess = () => { const q = r.result.transaction('shelves').objectStore('shelves').getAll(); q.onsuccess = () => { r.result.close(); ok(q.result.map(x => ({ gig: x.gig, temp: x.temp, songs: x.songs.length, names: x.songs.map(s => s[1].kept.name) }))); }; }; }));
const time = (p, i, box, v) => p.locator('#list li').nth(i).locator(box).fill(v).then(() => p.locator('#list li').nth(i).locator(box).press('Tab'));
const count = p => p.locator('#tracks li').count(), wait = ms => new Promise(r => setTimeout(r, ms));
const T = {};
let whole = null; const single = async () => { if (whole) return whole; const c = await browser(), p = await page(c); await choose(p); await make(p); await until(p, /5 songs ready/); whole = await zip(p, 'single'); await c.close(); return whole; };

T.reload = async () => {
  const c = await browser(); let p = await page(c); await choose(p); ok('nothing offered the first time', await said(p) === '' && await p.isHidden('#album-delete'), await said(p));
  await make(p); await until(p, /[2-4] of 5 songs done/); await wait(300); await p.close();              // tab gone, no warning
  p = await page(c); await wait(500); const kept = (await records(p))[0]; ok('says songs are kept before the recording is chosen', /made last time (is|are) kept/.test(await said(p)), await said(p)); ok('delete button is there, 44 px', await p.isVisible('#album-delete') && (await p.locator('#album-delete').boundingBox()).height >= 44);
  await p.locator('#album').screenshot({ path: join(work, 'kept.png') });
  await choose(p); ok('says what is made', new RegExp(`^${kept.songs} of 5 songs are already made`).test(await said(p)), await said(p));
  const before = await disk(p); ok('unfinished files are gone', before.length === kept.songs, before.join(' '));
  await p.locator('#album').screenshot({ path: join(work, 'offer.png') }); ok('no sideways scroll at 390', await p.evaluate(() => document.documentElement.scrollWidth <= 390));
  await make(p); await until(p, /5 songs ready/); ok('only the rest are made', (await disk(p)).length === 5 && new RegExp(`${kept.songs} of them made earlier`).test(await said(p)), await said(p));
  await p.locator('#album').screenshot({ path: join(work, 'ready.png') });
  const got = await zip(p, 'resumed'); ok('album is byte for byte the one made in a single run', got === await single(), `${got.split('\n').length} files`);
  ok('saved: no record left', !(await records(p)).length); ok('and the players still work', await p.evaluate(async () => (await (await fetch(document.querySelector('#tracks audio').src)).blob()).size > 1e5));
  await p.close(); p = await page(c); await wait(800); ok('saved: files gone at the next visit', !(await disk(p)).length && !/kept/.test(await said(p))); ok('no page errors', !p.errors.length, p.errors.join()); await c.close();
};
T.crash = async () => { // the whole browser killed: files and records must agree afterwards
  const dir = mkdtempSync(join(work, 'crash-')); let c = await browser(dir), p = await page(c); await choose(p); await make(p); await until(p, /[2-3] of 5 songs done/); await wait(400);
  for (const n of readdirSync('/proc').filter(n => +n && +n !== process.pid)) try { if (readFileSync(`/proc/${n}/cmdline`, 'utf8').split('\0').includes(`--user-data-dir=${dir}`)) process.kill(+n, 'SIGKILL'); } catch { /* already gone */ }
  await c.close().catch(() => {}); rmSync(join(dir, 'SingletonLock'), { force: true });
  c = await browser(dir); p = await page(c); await wait(500); const r = await records(p); ok('songs survive a killed browser', r[0]?.songs >= 1, JSON.stringify(r)); await choose(p); console.log('     ', await said(p)); await make(p); await until(p, /5 songs ready/); console.log('     ', await said(p));
  ok('and the album is the single-run one', await zip(p, 'crashed') === await single()); await c.close();
};
T.changed = async () => {
  const c = await browser(); let p = await page(c); await choose(p); await make(p); await until(p, /5 songs ready/); const first = await disk(p); await p.close();
  p = await page(c); await choose(p); ok('all kept', /All 5 songs are already made/.test(await said(p)), await said(p));
  await time(p, 2, '.at.to', '5:35'); ok('a changed end is noticed', /^4 of 5/.test(await said(p)), await said(p));
  await p.locator('#list li').nth(0).locator('select').selectOption({ label: 'another song…' }); await p.locator('#list li').nth(0).locator('input[aria-label="song title"]').fill('new name'); await p.keyboard.press('Enter'); ok('a new name alone needs nothing made', /^4 of 5/.test(await said(p)));
  await p.check('#album-clap'); ok('another setting: songs with a different cut or setting aren’t reused', await said(p) === '', await said(p)); await p.uncheck('#album-clap');
  await make(p); await until(p, /5 songs ready/); const after = await disk(p); ok('one song made again', after.length === first.length + 1 && /4 of them made earlier/.test(await said(p)), await said(p));
  const a = await zip(p, 'changed'); await c.close();
  // the same change made without a reload in between
  const d = await browser(); p = await page(d); await choose(p); await make(p); await until(p, /5 songs ready/); await time(p, 2, '.at.to', '5:35'); await p.locator('#list li').nth(0).locator('select').selectOption({ label: 'another song…' }); await p.locator('#list li').nth(0).locator('input[aria-label="song title"]').fill('new name'); await p.keyboard.press('Enter');
  await make(p); await until(p, /5 songs ready/); const b = await zip(p, 'changed-once'); ok('same bytes as changing it without a reload', a === b); const s = await single(), diff = a.split('\n').filter(x => /mp3 /.test(x) && !s.includes(x)); ok('only songs 1 (name) and 3 (cut) differ from the first album', diff.length === 2, diff.map(x => x.split('/').pop().split(' ').slice(0, 3).join(' ')).join(', ')); await d.close();
};
T.other = async () => {
  const c = await browser(); let p = await page(c); await choose(p); await make(p); await until(p, /[1-4] of 5 songs done/); await wait(300); await p.close();
  // same name and size, different sound: frames swapped about in the middle
  const dir = join(work, 'same'); mkdirSync(dir); const b = readFileSync(GIG), n = b.length, x = Buffer.concat([b.subarray(0, n * 0.2 | 0), b.subarray(n * 0.5 | 0, n * 0.8 | 0), b.subarray(n * 0.2 | 0, n * 0.5 | 0), b.subarray(n * 0.8 | 0)]); writeFileSync(join(dir, 'example.mp3'), x);
  p = await page(c); await choose(p, join(dir, 'example.mp3')); ok('same name and size, other sound: nothing reused, old songs deleted', x.length === n && await said(p) === '' && !(await records(p)).length && !(await disk(p)).length, await said(p));
  await make(p); await until(p, /[1-4] of 5 songs done/); await wait(300); await p.close();
  // same name, another size
  const dir2 = join(work, 'short'); mkdirSync(dir2); writeFileSync(join(dir2, 'example.mp3'), b.subarray(0, n * 0.12 | 0)); p = await page(c); await choose(p, join(dir2, 'example.mp3')); ok('same name, other size: nothing reused, old songs deleted', await said(p) === '' && !(await records(p)).length && !(await disk(p)).length, await p.textContent('#status')); await c.close();
};
T.damaged = async () => {
  const c = await browser(); let p = await page(c); await choose(p); await make(p); await until(p, /5 songs ready/); await p.close(); p = await page(c); await wait(500);
  const names = (await records(p))[0].names; // one byte changed, one cut short, one missing, and a stray
  await p.evaluate(async ([a, b, d]) => { const r = await (await navigator.storage.getDirectory()).getDirectoryHandle('gig-tool-temp'); let dir; for await (const x of r.values()) dir = x; const w = async (n, f) => { const h = await dir.getFileHandle(n, { create: true }), s = await h.createWritable({ keepExistingData: true }); await f(s, await h.getFile()); await s.close(); };
    await w(a, s => s.write({ type: 'write', position: 5000, data: new Uint8Array([1, 2, 3]) })); await w(b, (s, f) => s.truncate(f.size - 10)); await dir.removeEntry(d); await w('99.mp3', s => s.write('half')); }, names);
  await choose(p); ok('only the two sound files are used', /^2 of 5/.test(await said(p)), await said(p)); ok('the rest are deleted', (await disk(p)).length === 2); await make(p); await until(p, /5 songs ready/); ok('album is the single-run one', await zip(p, 'damaged') === await single()); await c.close();
};
T.tabs = async () => {
  const c = await browser(); const a = await page(c); await choose(a); await make(a); await until(a, /[1-3] of 5 songs done/);
  const b = await page(c); await choose(b); ok('second tab: nothing taken from the first', await said(b) === '' && await b.isHidden('#album-delete'), await said(b)); await make(b);
  await until(a, /5 songs ready/); await until(b, /5 songs ready/); const r = await records(a); ok('a folder and a record each', r.length === 2 && r[0].temp !== r[1].temp && r.every(x => x.songs === 5) && (await disk(a)).length === 10);
  const za = await zip(a, 'tab-a'); ok('first tab saved; second still has its songs', (await records(b)).length === 1 && (await disk(b)).length === 10); await a.close();
  const e = await page(c); await wait(800); ok('a third tab clears only the closed one’s', (await disk(e)).length === 5 && !/kept/.test(await said(e))); 
  const zb = await zip(b, 'tab-b'), s = await single(); ok('both albums are the single-run one', za === s && zb === s); await b.close(); await e.close();
  // both closed unsaved: only the newest stays
  const f = await page(c), g = await page(c); await choose(f); await make(f); await until(f, /[1-4] of 5 songs done/); await choose(g); await make(g); await until(g, /[1-4] of 5 songs done/); await f.close(); await wait(300); await g.close(); const h = await page(c); await wait(1000); ok('two unfinished tabs closed: one gig’s songs kept', (await records(h)).length === 1 && new Set((await disk(h)).map(x => x.split('/')[0])).size === 1); await c.close();
};
T.begun = async () => { // the setting comes back with the gig; another gig in the same tab clears the first
  const c = await browser(); let p = await page(c); await choose(p); await p.check('#album-clap'); await make(p); await until(p, /[1-4] of 5 songs done/); await wait(300); await p.close();
  p = await page(c); await choose(p); ok('the applause setting is remembered', await p.isChecked('#album-clap') && /of 5 songs (is|are) already made/.test(await said(p)), await said(p)); await make(p); await until(p, /4 of 5 songs done|5 songs ready/);
  const f = join(work, 'another.mp3'); writeFileSync(f, readFileSync(GIG).subarray(0, size * 0.12 | 0)); await p.setInputFiles('#file', f); await p.waitForFunction(() => /^another/.test(document.getElementById('gigname').textContent), null, { timeout: 60000 }); await wait(1500);
  ok('another gig begun: the first one’s songs deleted', !(await disk(p)).length && !(await records(p)).length && await said(p) === '' && await p.isHidden('#album-delete') && !await count(p), (await disk(p)).join()); await make(p); await until(p, /ready/); ok('and its own are kept', (await records(p))[0].gig.startsWith('another.mp3'), await said(p)); ok('no page errors', !p.errors.length, p.errors.join()); await c.close();
};
T.long = async () => { // nothing made up: the ear's own list, whole songs
  const c = await browser(null, '[]'); let p = await page(c); await choose(p); console.log('     ', await p.textContent('#status')); const n = await p.locator('#list li').count(), go = async () => { await make(p); await until(p, /songs ready/, 900000); console.log('     ', await said(p)); };
  await make(p); await until(p, /[2-3] of \d songs done/, 900000); await wait(300); await p.close(); p = await page(c); await choose(p); console.log('     ', await said(p)); await go(); const a = await zip(p, 'long-resumed'); await p.close();
  p = await page(c); await choose(p); ok('after saving, nothing is offered', await said(p) === '' && !(await records(p)).length); await go(); ok(`${n} whole songs: resumed and single-run albums are the same bytes`, await zip(p, 'long-single') === a); await c.close();
};
T.delete = async () => {
  const c = await browser(); let p = await page(c); await choose(p); await make(p); await until(p, /5 songs ready/); await p.click('#album-delete'); ok('asks once more', /press again/.test(await p.textContent('#album-delete')) && (await disk(p)).length === 5);
  await p.click('#album-delete'); await until(p, /Stored songs deleted/); ok('deleted', !(await disk(p)).length && !(await records(p)).length && !await count(p) && await p.isHidden('#album-delete') && await p.isHidden('#album-mp3'));
  await make(p); await until(p, /5 songs ready/); await p.close(); p = await page(c); await wait(600); await p.click('#album-delete'); await p.click('#album-delete'); await until(p, /Stored songs deleted/); ok('and before the recording is chosen', !(await disk(p)).length && !(await records(p)).length);
  await choose(p); await make(p); await until(p, /[1-4] of 5 songs done/); await p.click('#album-stop'); await until(p, /Stopped/); console.log('     ', await said(p)); await choose(p); ok('same recording chosen again in one visit: songs kept', /of 5 songs (is|are) already made/.test(await said(p)), await said(p));
  await make(p); await until(p, /5 songs ready/); ok('album is the single-run one', await zip(p, 'deleted') === await single()); await p.click('#album-delete'); await until(p, /ten minutes/); ok('after saving, files wait for the download', (await disk(p)).length === 5 && !(await records(p)).length); ok('no page errors', !p.errors.length, p.errors.join()); await c.close();
};
T.private = async () => {
  const b = await chromium.launch(), c = await b.newContext({ acceptDownloads: true }); await c.addInitScript(s => { localStorage.gta_gigs ||= s; Object.defineProperty(navigator, 'hardwareConcurrency', { value: 3 }); }, list('example.mp3', size));
  const p = await page(c); await choose(p); await make(p); await until(p, /5 songs ready/); console.log('      private window:', (await disk(p)).length, 'files,', (await records(p)).length, 'records'); ok('private window: album is the single-run one', await zip(p, 'private') === await single()); await b.close();
};
// Things the browser may refuse, in the page and in its workers.
const refuse = { 
  'no private storage': [`navigator.storage.getDirectory = () => Promise.reject(new DOMException('no', 'SecurityError'))`, 0], 'no OPFS at all': [`delete globalThis.FileSystemFileHandle; delete StorageManager.prototype.getDirectory`, 0],
  'disk full from the start': [`if (globalThis.FileSystemSyncAccessHandle) FileSystemSyncAccessHandle.prototype.write = () => { throw new DOMException('full', 'QuotaExceededError'); }`, 0],
  'disk full during the third song': [`if (globalThis.FileSystemSyncAccessHandle) { const w = FileSystemSyncAccessHandle.prototype.write; let n = 0; FileSystemSyncAccessHandle.prototype.write = function (b, o) { if ((n += b.byteLength) > 1.8e6) throw new DOMException('full', 'QuotaExceededError'); return w.call(this, b, o); }; }`, 1],
  'no IndexedDB': [`Object.defineProperty(globalThis, 'indexedDB', { get() { throw new DOMException('no', 'SecurityError'); } })`, 0], 'records can’t be written': [`if (globalThis.IDBObjectStore) IDBObjectStore.prototype.put = () => { throw new DOMException('full', 'QuotaExceededError'); }`, 0],
  'no locks': [`Object.defineProperty(navigator, 'locks', { value: undefined })`, 0],
};
T.refused = async () => {
  for (const [what, [js, keeps]] of Object.entries(refuse)) {
    const c = await browser(); await c.addInitScript(js); await c.route('**/audio/worker.js', async r => r.fulfill({ contentType: 'text/javascript', body: js + ';\n' + readFileSync(join(root, 'audio/worker.js'), 'utf8') }));
    let p = await page(c); await choose(p); await make(p); await until(p, /5 songs ready/); const n = p.errors.length; await p.close(); p = await page(c); await choose(p); const s = await said(p); await make(p); await until(p, /5 songs ready/);
    const same = await zip(p, what.replace(/\W/g, '-')) === await single(); ok(what, same && !n && !p.errors.length && (keeps ? /of 5/.test(s) : s === ''), `after a reload: “${s}”; “${await said(p)}” ${p.errors}`); await c.close();
  }
};
T.full = async () => { // a disk that is really full: Chromium's own limit
  const c = await browser(); let p = await page(c); const s = await c.newCDPSession(p); await s.send('Storage.overrideQuotaForOrigin', { origin: url.slice(0, -1), quotaSize: 3.2e6 });
  await choose(p); await make(p); await until(p, /5 songs ready/); console.log('     ', (await disk(p)).join(' '), JSON.stringify((await records(p)).map(r => r.songs))); ok('real quota limit: album is the single-run one', await zip(p, 'full') === await single()); await c.close();
};
for (const [n, f] of Object.entries(T)) if (!only.length || only.includes(n)) { console.log(n); const t = Date.now(); try { await f(); } catch (e) { ok(n, false, e.stack.split('\n').slice(0, 4).join(' | ')); } console.log(`      ${((Date.now() - t) / 1000).toFixed(0)} s`); }
srv.close(); if (process.env.GIG_KEEP_OUT) console.log(work); else rmSync(work, { recursive: true, force: true });
console.log(bad ? `FAIL ${bad}` : 'ok'); process.exit(bad ? 1 : 0);
