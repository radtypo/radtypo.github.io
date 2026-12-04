"""Keep camera metadata (GPS above all) out of the site's images.

  python3 scripts/clean_images.py --check-staged   used by the pre-commit hook: refuses a commit
                                                   that adds an image carrying EXIF or XMP
  python3 scripts/clean_images.py --check FILE...  same test on files on disk
  python3 scripts/clean_images.py --strip FILE...  remove EXIF/XMP/comments in place, losslessly

--strip never re-compresses: JPEGs go through jpegtran (keeps the ICC colour profile; if the
photo relied on an EXIF orientation tag, the pixels are rotated losslessly first so it still
displays upright), PNGs just lose their metadata chunks.

A photo that carried GPS has already been served under its name: give the cleaned file a new
filename so Cloudflare and browsers (images cached 30 days) stop handing out the old copy.

Install the hook once per clone:  ln -sf ../../scripts/pre-commit .git/hooks/pre-commit
"""
import os
import subprocess
import sys

IMAGE_EXT = ('.jpg', '.jpeg', '.png')


# ── detection (stdlib only) ───────────────────────────────────────────────
def jpeg_segments(data):
    """Yield (marker, payload) for each header segment before the image data."""
    if data[:2] != b'\xff\xd8':
        return
    i = 2
    while i + 4 <= len(data):
        if data[i] != 0xFF:
            return
        marker = data[i + 1]
        if marker == 0xDA:          # start of scan: header is over
            return
        if marker in (0x01, *range(0xD0, 0xD8)):
            i += 2
            continue
        length = int.from_bytes(data[i + 2:i + 4], 'big')
        yield marker, data[i + 4:i + 2 + length]
        i += 2 + length


def png_chunks(data):
    if data[:8] != b'\x89PNG\r\n\x1a\n':
        return
    i = 8
    while i + 8 <= len(data):
        length = int.from_bytes(data[i:i + 4], 'big')
        kind = data[i + 4:i + 8]
        yield kind, data[i + 8:i + 8 + length], i, 12 + length
        i += 12 + length


def metadata(data):
    """Names of the metadata blocks found: exif, xmp, gps (gps also implies exif or xmp)."""
    found = set()
    for marker, payload in jpeg_segments(data):
        if marker == 0xE1 and payload.startswith(b'Exif\x00\x00'):
            found.add('exif')
            if exif_has_gps(payload[6:]):
                found.add('gps')
        elif marker == 0xE1 and b'ns.adobe.com/xap' in payload[:64]:
            found.add('xmp')
            if b'GPSLatitude' in payload or b'GPSLongitude' in payload:
                found.add('gps')
        elif marker == 0xFE:
            found.add('comment')
    for kind, payload, _, _ in png_chunks(data):
        if kind == b'eXIf':
            found.add('exif')
            if exif_has_gps(payload):
                found.add('gps')
        elif kind in (b'iTXt', b'tEXt', b'zTXt'):
            if payload.startswith(b'XML:com.adobe.xmp'):
                found.add('xmp')
                if b'GPSLatitude' in payload:
                    found.add('gps')
    return found


def exif_has_gps(tiff):
    """True if IFD0 of this TIFF/EXIF block points at a GPS IFD with any entries."""
    if len(tiff) < 8 or tiff[:2] not in (b'II', b'MM'):
        return False
    order = 'little' if tiff[:2] == b'II' else 'big'
    u16 = lambda o: int.from_bytes(tiff[o:o + 2], order)
    u32 = lambda o: int.from_bytes(tiff[o:o + 4], order)
    ifd = u32(4)
    if ifd + 2 > len(tiff):
        return False
    for n in range(u16(ifd)):
        entry = ifd + 2 + 12 * n
        if u16(entry) == 0x8825:                 # GPSInfo
            gps = u32(entry + 8)
            return gps + 2 <= len(tiff) and u16(gps) > 0
    return False


def exif_orientation(data):
    for marker, payload in jpeg_segments(data):
        if marker == 0xE1 and payload.startswith(b'Exif\x00\x00'):
            tiff = payload[6:]
            order = 'little' if tiff[:2] == b'II' else 'big'
            u16 = lambda o: int.from_bytes(tiff[o:o + 2], order)
            ifd = int.from_bytes(tiff[4:8], order)
            for n in range(u16(ifd)):
                entry = ifd + 2 + 12 * n
                if u16(entry) == 0x0112:
                    return u16(entry + 8)
    return 1


# ── stripping ─────────────────────────────────────────────────────────────
JPEGTRAN_OP = {2: ['-flip', 'horizontal'], 3: ['-rotate', '180'], 4: ['-flip', 'vertical'],
               5: ['-transpose'], 6: ['-rotate', '90'], 7: ['-transverse'], 8: ['-rotate', '270']}


def strip(path):
    data = open(path, 'rb').read()
    if path.lower().endswith('.png'):
        out = bytearray(data[:8])
        for kind, payload, start, size in png_chunks(data):
            if kind in (b'eXIf', b'tEXt', b'iTXt', b'zTXt', b'tIME'):
                continue
            out += data[start:start + size]
        open(path, 'wb').write(bytes(out))
        return
    op = JPEGTRAN_OP.get(exif_orientation(data), [])
    tmp = path + '.tmp'
    base = ['jpegtran', '-copy', 'icc', '-optimize']
    # -perfect refuses a rotation that would have to drop edge pixels; fall back to -trim
    # (loses at most 15px on one edge) only in that case
    if subprocess.run(base + op + (['-perfect'] if op else []) + ['-outfile', tmp, path],
                      capture_output=True).returncode != 0:
        subprocess.run(base + op + ['-trim', '-outfile', tmp, path], check=True)
    os.replace(tmp, path)


# ── commands ──────────────────────────────────────────────────────────────
def staged_images():
    names = subprocess.run(['git', 'diff', '--cached', '--name-only', '--diff-filter=ACMR'],
                           capture_output=True, text=True, check=True).stdout.split('\n')
    for name in names:
        if name.lower().endswith(IMAGE_EXT):
            blob = subprocess.run(['git', 'show', ':' + name], capture_output=True, check=True).stdout
            yield name, blob


def report(items):
    bad = [(name, found) for name, data in items if (found := metadata(data) - {'comment'})]
    for name, found in bad:
        print(f"  {name}: {', '.join(sorted(found))}")
    return bad


def main(argv):
    if not argv or argv[0] not in ('--check-staged', '--check', '--strip'):
        print(__doc__)
        return 2
    cmd, files = argv[0], argv[1:]
    if cmd == '--strip':
        for f in files:
            before = metadata(open(f, 'rb').read())
            strip(f)
            after = metadata(open(f, 'rb').read())
            print(f"{f}: removed {', '.join(sorted(before)) or 'nothing'}" + (f' (still: {after})' if after else ''))
        return 0
    items = staged_images() if cmd == '--check-staged' else ((f, open(f, 'rb').read()) for f in files)
    bad = report(items)
    if bad:
        print('\nThese images carry camera metadata (gps = where the photo was taken).'
              '\nClean them first:  python3 scripts/clean_images.py --strip <file>'
              '\n(a photo already published with GPS needs a new filename too)')
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
