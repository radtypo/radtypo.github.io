// Runs the ear off the main thread. Audio comes in as mono pieces at RATE; only results go back.
import { Extractor } from './features.js'; import { identify } from './identify.js';
let ex = null; const kept = {};
onmessage = ({ data: m }) => {
  try {
    if (m.t === 'begin') ex = new Extractor();
    else if (m.t === 'audio') { ex.push(m.x); postMessage({ t: 'ate', id: m.id }); }
    else if (m.t === 'end') { kept[m.id] = ex.finish(); ex = null; const k = kept[m.id]; if (m.id !== 'gig') delete kept[m.id]; postMessage({ t: 'feat', id: m.id, feat: k }); }
    else if (m.t === 'identify') {
      const r = identify(m.gig || kept.gig, m.refs, { ...m.cfg, progress: p => postMessage({ t: 'progress', p }) });
      delete r.align; postMessage({ t: 'result', r });
    }
  } catch (e) { postMessage({ t: 'error', id: m.id, message: String(e?.message || e) }); }
};
