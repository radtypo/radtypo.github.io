// Small things every part of the page uses.
export const $ = id => document.getElementById(id);
export const el = (t, p = {}, ...k) => { const e = Object.assign(document.createElement(t), p); e.append(...k); return e; };
export const mmss = s => { s = Math.max(0, Math.round(s)); const h = s / 3600 | 0, m = (s % 3600) / 60 | 0, q = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${q}` : `${m}:${q}`; };
// Inside a Claude artifact the viewer must allow a download; anywhere else a plain link does it.
export async function save(filename, blob) {
  if (window.claude?.use) { const d = await Promise.race([window.claude.use('downloads'), new Promise(r => setTimeout(r, 8000, null))]); if (!d) throw Error('downloads aren’t available in this view'); await d.save({ filename, data: blob }); return `Saved ${filename}.`; }
  const u = URL.createObjectURL(blob); el('a', { href: u, download: filename }).click(); setTimeout(() => URL.revokeObjectURL(u), 60000); return `Saved ${filename}.`;
}
