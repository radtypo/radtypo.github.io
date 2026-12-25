# Photographing the test disc

Two photos decide everything: one with the torch beside the lens, one with a desk lamp. Allow ten minutes.

## You need

A dark room, your phone, a second phone or a small torch, something matt and dark to lie the disc on, and a way to hold the phone still
(a pile of books with a shelf across, or a tripod with an arm).

## Photo 1: torch beside the lens (the one the program reads)

1. Wipe the dust off the disc. Lay it flat, test side up, on the dark cloth. Turn the room lights off and close the curtains.
2. Hold the phone level, **65 cm above the disc**. The point **halfway between the lens and the torch** goes straight over the spindle
   hole, within **5 mm**. A key on a thread hanging from that point shows you where "straight down" is.
3. **Use 2x, never 3x or more, and an ordinary 4:3 photo.** The disc should nearly fill the frame, with the whole rim in and a little table
   all round. If the rim doesn't fit, use less zoom. Don't move closer instead. Cover each lens with a finger to find which one is
   working, and measure from that one.
4. Put the torch **right against the lens**, pointing straight down. The phone's own flash, switched on as a torch, is close enough on most
   phones. If you use a separate torch, its centre should be within 15 mm of the lens.
5. Look at the screen. The grooves should shine evenly all the way round. If you see a bright bar or a bow-tie, the halfway point isn't
   over the hole: shift the phone a few millimetres until it evens out.
6. Tap the disc to focus. Slide the brightness down until no part of the grooves is pure white.
7. Use the timer so you don't shake it. No portrait mode, no filter, no night mode, no document scan. Take three.
8. Turn the disc a quarter turn and take three more. Which way up it is doesn't matter.

## Photo 2: desk lamp and a tilt (for your eyes)

1. Put a desk lamp on the far side of the table, about 70 cm away and 40 cm up. Room still dark.
2. Hold the disc and tilt it slowly towards the lamp until shapes appear. Then photograph it at that angle.
3. The program can't read this one. It shows what someone would see at home, so note how hard you had to look.

## Then

Send the **original files** (not through a chat app: they get shrunk) and the cutter's answers from `cut-sheet.md`. To read one:

```
python3 scripts/groove/read_test.py photo.jpg                  if the mono file was cut
python3 scripts/groove/read_test.py photo.jpg --file stereo    if the stereo file was cut
```

If the file was remade, add `--plan test.json` (it's made beside the WAV).

- **fine**, **bold** or **stop** comes with the settings for the next disc.
- **can't tell** means the photo, not the disc. It says what to change.
- Believe a verdict only when two or more of the photos agree. Never call it off on one "stop".
- Check the label in the photo. If it reads normally but the program says "mirror image", the picture was cut backwards.
