# Test side: notes for the cutter

**This side is meant to be hiss.** It is a test pattern, not music and not a fault. Loud hiss roughens the groove and quiet hiss leaves
it smooth, so shapes should show on the disc under a torch. One disc will tell us whether that works on your lathe.

**Your head comes first.** If you think any of this is too much for it, cut it quieter or don't cut it, and tell us which.

## The file

- One side of a 12", 33⅓ rpm, 18 minutes, 44.1 kHz, 16-bit. Highest peak in the file: about -6.2 dBFS.
- `test-tone.wav`: a minute of the level tone. The side opens with 12 seconds of the same tone. For the stereo file use
  `test-tone-stereo.wav` (left and right the same).
- With the tone set right, the loudest hiss reaches 10 cm/s peak, and 11 for an instant at the edges of fine lines.
- **Which file:** `test-mono.wav` if your head is mono, or you aren't sure. `test-stereo.wav` only if your head is stereo: it has
  up-and-down patches (left and right out of phase), which a mono head would cancel to silence. Please leave them out of phase.

## Settings

| | |
|---|---|
| Groove spacing | **Fixed**, 176.5 grooves per inch (0.144 mm). No automatic or variable pitch. |
| Where it goes | Add your normal lead-in, lead-out and locked groove; start the file at 146 mm. It ends at about 60 mm. **Lift the head before 57 mm, whatever is playing.** |
| Groove | 60–70 µm wide with no signal; don't go shallower. |
| Disc | Plain black, flat, blank other side. |
| RIAA | **On.** The file already allows for it. |
| Limiter, de-esser, high cut, bass mono, loudness | **All off.** |
| Level | 1 kHz tone at -12 dBFS = **5 cm/s peak, sideways** (3.5 RMS sideways; 2.5 RMS per channel on a stereo head). That is **3 dB below** the usual 7 cm/s peak reference. Set it on scrap with `test-tone.wav` before cutting. Under a microscope the groove swings 16 µm side to side. Can't measure it? Tell us before cutting. |
| Player | Straight through at 44.1 kHz, no sample-rate conversion, no pauses. Same device you'd use for a real job. |
| Speed | Platter locked and warmed up. Don't touch the pitch control. |

If spacing or radii differ, **don't cut; tell us first**. We'll make a new file to fit.

## What plays when

| time | what |
|---|---|
| 0:00 | Level tone, 5 cm/s |
| 0:12 | Twelve short ticks of hiss every turn (the spokes), 2 cm/s. They carry on almost to the end |
| 0:25 | Outer patches, quiet: 2 cm/s |
| 1:47 | Spokes go to 5 cm/s |
| 1:55 | Outer patches, medium: 5 cm/s. **Feel the head during this one too:** its 3-8 kHz patches have the same peak acceleration as the 10 cm/s section |
| 3:17 | **Spokes go to 10 cm/s and stay there; loudest patches from 3:25.** Nothing above 3 kHz. Feel the head after this |
| 5:05 | Picture, letter and fine lines, up to 10 cm/s. The longest section, 8 minutes |
| 13:12 | Inner patches at 2 cm/s, then 5 at 14:42 and 10 at 16:12. **The spokes stay at 10 cm/s throughout** |
| 17:47 | Silence to the end |

The loudest hiss never lasts more than about a tenth of a second at a time. The file is within 3 dB of its loudest for a quarter of
the side. It is still much steadier than music, with no quiet verses for the head to cool in.

## When to stop

- **Stop if** the head gets hotter than you like, the fuse or protection trips, the swarf jams, or the cut starts to tear.
- Good places to stop are 1:45, 3:15, 5:05 and 13:12. A side stopped early is still useful, so please send it.
- If 5 cm/s is fine but 10 isn't, tell us and we'll send a quieter file.

## What to tell us afterwards

1. Which file you cut, and the date.
2. Lathe, head (mono or stereo), turntable, stylus, and the disc material.
3. The groove spacing you really used, and the first and last groove if you know them.
4. The level the tone was cut at, and how you measured it.
5. Anything in the chain you couldn't switch off.
6. What played the file (computer and sound card, or player).
7. How hot the head got, and whether you stopped or changed anything on the way.
