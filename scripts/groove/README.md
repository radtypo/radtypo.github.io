# groove picture

Cover art in, an audio side out. Loud hiss roughens the groove, quiet hiss leaves it smooth, so the
cover shows when the disc is tilted to a lamp. **Everything here is simulated until a real disc is
cut and photographed.** Never report a simulated score as a result.

| file | what it does |
|---|---|
| `engine.js` | the whole encoder, no dependencies, browser and Node. `page/engine.js` is a copy: `cp` after a change |
| `make_side.js` | command line: `node scripts/groove/make_side.js cover.jpg out.wav --lpi 200 --ppm 0 --style fine` |
| `optics.py` | simulated photo of a side under a lamp, from the WAV |
| `score.py` | names the cover from a photo, or says there is no picture |
| `speed.py` | measures turntable speed against the audio clock; twist from spokes; live lock |
| `make_test.js`, `read_test.py` | the one test side that decides the project, and the program that reads its photo |
| `cut-sheet.md`, `photo-sheet.md` | for the cutter, and for photographing the disc |
| `job.js` | one paid or test job: artwork + machine profile in, WAV, cut sheet, preview and a remakeable record out |
| `artwork.js` | how well a cover will survive as a disc picture |
| `machines/` | one profile per lathe; `example.json` is invented, for rehearsals only |
| `private/` | ignored by git: research, prices, draft messages |
| `page/` | the private try-it page (a Claude artifact, not part of the site) |

## Conventions every tool shares
- Seen from above, a record turns clockwise, so the groove runs **anticlockwise** on the disc, rim inwards.
  Angle `a` is in turns, anticlockwise from 12 o'clock; sample 0 is `a = 0`, radius `rOut`.
- Defaults (`engine.js` DEFAULTS): 33⅓ rpm, 176.5 grooves/inch (assumed), 146 → 59.64 mm, 600 turns, 18 min,
  1-3 kHz constant-envelope hiss, RIAA boost taken out of the file, loudest hiss meant for 10 cm/s peak.
- **Dark cover areas are loud** (`invert`, on by default). With a torch right beside the lens, straight above,
  smooth groove shines back and hiss looks dark. A lamp off to one side shows only a strip.
- `ppm > 0`: the platter runs fast against the audio clock.
- Python tools use numpy, scipy, Pillow and opencv-python-headless.

## Rules
- Only released covers (`page/covers.json`, 21 of them). Never unreleased songs, demos, album club or Drive.
- Audio, test photos and answer keys stay out of git. Nothing goes to a cutter, label or plant without the artist.

## Where it stands (2026-12-25)
- **Nothing has been cut.** All results below are from simulated photos.
- `score.py` (sha256 63efa8e2…) passed a hidden exam run once by a separate agent, pass marks set beforehand: 63/63 expected photos,
  1 false pick in 70 controls, 32/40 harder ones with no wrong names (all 8 misses were narrow desk-lamp strips). That exam is spent:
  after any change to `score.py`, a new claim needs a new exam.
- Next: the cutter's numbers, then `make_test.js` for their machine, one test disc, `read_test.py` on its photos.
- Tests: `node tests/{engine,light,make_test,job}.test.js`, `python3 tests/test_read_test.py`, `python3 tests/test_speed.py` (3-5 min).
