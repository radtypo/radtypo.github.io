# gig-tool/audio

Long phone recording in, levelled live album out. Vanilla ES modules, no build step, nothing leaves the device.

```js
import { openRecording } from './decode.js';
import { makeAlbum, packAlbum } from './album.js';

const rec = await openRecording(file, { onWarning, onProgress });
// { duration, sampleRate, channels, container, codec, recordedAt?, fileModified? }
await rec.read(60, 90);                       // Float32Array per channel, native rate
await rec.stream(11025, (mono, at) => {});    // whole gig, mono, a block at a time (flat memory)
await rec.analysis(11025, p => {});           // the same as one array: 160 MB an hour

const album = await makeAlbum(rec, [{ title, start, end }], { artist, album, year, cover: { mime, data } },
  { onProgress: ({ stage, done, song }) => {}, onTrack: t => {}, signal, shelf, applause: false, mp3: true, wav: true, kbps: 256, target: -14, workers });
// album.tracks[i] = { n, title, start, end, duration, lufs, truePeakDb, sourceLufs, makeupDb, rideDb, limiting, clipping, notes, mp3, wav }
const zip = await packAlbum(album, { formats: ['mp3', 'wav'], sourceName, startedAt, venue, date });
await album.release();                        // after saving: deletes the working files (else they go when the page is next opened)
```

| file | what |
|---|---|
| `decode.js` | `openRecording`; uses `mp4.js`, `containers.js`, `alac.js`, `reader.js`, `resample.js` |
| `master.js` | loudness, tone, clipping, gain planning, rendering (pure maths) |
| `export.js` | WAV, MP3, ID3, ZIP, CUE, set list |
| `album.js`, `worker.js` | the job: tone once for the gig, then a song per worker |
| `shelf.js` | finished songs, kept between runs and after the page closes |
| `vendor/lamejs/` | LAME in JavaScript, unmodified, LGPL: credit it and link lame.sourceforge.net |

`shelf: newShelf()` (`shelf.js`) keeps finished songs between runs on one recording. After a stop, a failure or a correction only the songs whose
cut changed are made again, and new names are free; the caller then calls `shelf.release()`. Without one, a failed run keeps nothing.

`shelf: await openShelf(await aboutFile(key, file))` also brings back songs made before the page was closed or killed (MP3 only), with the
tone setting they were made with. A song counts only once its file is whole and recorded with its size and checksum. One gig is kept: opening
another deletes it. `shelf.forget()` after saving means nothing is offered again; the files go when the page is next opened. Each open page has
its own folder and lock, so two tabs never share files. **If a change here makes the same cut sound different, raise `SOUND` in `shelf.js`.**

Errors carry a `code`: `EMPTY`, `NO_MOOV`, `NO_AUDIO`, `UNSUPPORTED`, `TOO_LARGE`; their messages can be shown as they are.
Warnings: `WHOLE_FILE`, `TRUNCATED`, `ALIGN`.

Call `openRecording` on the page, not in a worker: `decodeAudioData` only exists there (a worker needs WebCodecs).
Finished songs are written to the browser's private storage (OPFS), so memory stays flat however long the gig is. If that
space fills up, the rest goes into Blobs. A closed page's files, other than the kept gig's, are deleted the next time the page opens (Web Locks). Where that
isn't allowed (private windows, sandboxed frames) they're Blobs and may sit in memory: about 10 MB a minute for WAV, 2 for MP3.
A mono recording comes out as two equal channels, measured as stereo.

## Tests

```sh
bash test/make-inputs.sh AUDIO_DIR in && bash test/make-gig.sh AUDIO_DIR gig
node test/dsp.test.mjs
node test/decode.test.mjs in            # demuxers, against ffmpeg
node test/browser-decode.test.mjs in    # Chrome's own decoder, against ffmpeg
node test/master.test.mjs gig gig.wav   # album levels, measured by ffmpeg
node test/browser-album.test.mjs gig.m4a gig/songs.json out --analysis
node test/browser-keep.test.mjs         # songs kept over a reload, a crash, two tabs, a full disk
```
`AUDIO_DIR` holds the public `*__00_release.mp3` files. `test/index.html` is the same thing by hand.
