// Runs the sound work off the page: one task at a time. It never sees the file,
// it asks the page for a few seconds of audio when it needs them.
import { measureTone, renderSong } from './album.js';
const waiting = new Map(); let id = 0;
onmessage = async ({ data: d }) => {
  if (d.id !== undefined) { waiting.get(d.id)(d.pcm); waiting.delete(d.id); return; }
  const { src, task } = d, progress = f => postMessage({ progress: f });
  src.read = (a, b) => new Promise(r => { waiting.set(++id, r); postMessage({ id, read: [a, b] }); });
  try {
    postMessage({ result: task.tone ? await measureTone(src, task.tone, task.opts, progress)
      : await renderSong(src, task.song, task.count, task.eq, task.meta, task.opts, progress) });
  } catch (e) { postMessage({ error: e.message || String(e) }); }
};
postMessage({ ready: true });
