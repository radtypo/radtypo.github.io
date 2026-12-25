import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join, extname } from 'node:path';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || '/opt/node22/lib/node_modules/playwright');
const root = fileURLToPath(new URL('../', import.meta.url));
export async function open() {
  const types = { '.js': 'text/javascript', '.html': 'text/html' };
  const srv = createServer(async (q, r) => { try { const p = decodeURIComponent(new URL(q.url, 'http://x').pathname); r.setHeader('content-type', types[extname(p)] || 'application/octet-stream'); r.end(await readFile(join(root, p))); } catch { r.statusCode = 404; r.end(); } });
  await new Promise(r => srv.listen(0, r));
  // A normal profile on disk: private windows keep everything in memory.
  const profile = mkdtempSync(join(process.env.GIG_TMP || tmpdir(), 'gig-chrome-'));
  const browser = await chromium.launchPersistentContext(profile, { acceptDownloads: true }), page = await browser.newPage();
  page.on('pageerror', e => console.log('page error', e.message)); page.on('console', m => m.type() === 'error' && !/favicon|404/.test(m.text()) && console.log('console', m.text()));
  await page.goto(`http://localhost:${srv.address().port}/test/index.html`); await page.waitForFunction('window.ready');
  return { page, profile, close: async () => { await browser.close(); srv.close(); rmSync(profile, { recursive: true, force: true }); } };
}
// Memory of the browser and everything it started: proportional set size, MB.
export function memory() {
  const kids = p => { try { return readFileSync(`/proc/${p}/task/${p}/children`, 'utf8').trim().split(' ').filter(Boolean).flatMap(k => [k, ...kids(k)]); } catch { return []; } };
  let pss = 0; for (const p of kids(process.pid)) try { pss += +readFileSync(`/proc/${p}/smaps_rollup`, 'utf8').match(/Pss:\s+(\d+)/)[1]; } catch {}
  return pss / 1024;
}
