import fs from 'node:fs'; import path from 'node:path'; import { WORK, features } from './lib.mjs';
fs.mkdirSync(WORK + '/dump', { recursive: true });
for (const id of process.argv.slice(2)) { const o = path.join(WORK, 'dump', id + '.f32'); if (fs.existsSync(o)) continue; const g = features(path.join(WORK, 'sim', id + '.m4a')); fs.writeFileSync(o, Buffer.from(g.sound.buffer, g.sound.byteOffset, g.sound.byteLength)); }
