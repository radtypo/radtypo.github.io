// Small things every part of the page uses.
export const $ = id => document.getElementById(id);
export const el = (t, p = {}, ...k) => { const e = Object.assign(document.createElement(t), p); e.append(...k); return e; };
export const mmss = s => { s = Math.max(0, Math.round(s)); const h = s / 3600 | 0, m = (s % 3600) / 60 | 0, q = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${q}` : `${m}:${q}`; };
// Inside a Claude artifact the viewer must allow a download; anywhere else a plain link does it.
export async function save(filename, blob) {
  if (window.claude?.use) { const d = await Promise.race([window.claude.use('downloads'), new Promise(r => setTimeout(r, 8000, null))]); if (!d) throw Error('downloads aren’t available in this view'); await d.save({ filename, data: blob }); return `Saved ${filename}.`; }
  const u = URL.createObjectURL(blob); el('a', { href: u, download: filename }).click(); setTimeout(() => URL.revokeObjectURL(u), 600000); return `Saved ${filename}.`;
}
// Long jobs: keep a phone's screen on, and ask before the page is closed. unsaved holds what would be lost.
export const unsaved = new Set(); let lock = null, jobs = 0;
addEventListener('beforeunload', e => { if (unsaved.size) { e.preventDefault(); e.returnValue = ''; } });
const light = async () => { try { if (jobs && !lock && document.visibilityState === 'visible') { const l = lock = await navigator.wakeLock.request('screen'); l.addEventListener('release', () => { if (lock === l) lock = null; }); if (!jobs) l.release(); } } catch { /* not offered here */ } };
document.addEventListener('visibilitychange', light);
export async function working(name, job) { jobs++; unsaved.add(name); light(); try { return await job(); } finally { jobs--; unsaved.delete(name); if (!jobs) lock?.release(); } }
// Redraw part of the page without losing the place of someone using a keyboard.
export function redraw(box, fn) {
  const all = () => [...box.querySelectorAll('button, input, select, textarea, summary')], a = document.activeElement, i = box.contains(a) ? all().indexOf(a) : -1, id = a?.id;
  fn(); if (i >= 0 && !box.contains(document.activeElement)) ((id && $(id)) || all()[i])?.focus({ preventScroll: true });
}
