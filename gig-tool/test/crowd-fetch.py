# Fetch the crowd recordings of CROWD.md one at a time out of the FSD50K archives, without downloading the archives: crowd-fetch.py DIR
# makes DIR/chosen.json and DIR/wav/<id>.wav, which simgig4.py reads as CROWD
import json, os, subprocess, struct, sys, zlib
D = sys.argv[1]; X = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'crowd.json'))); os.makedirs(D + '/wav', exist_ok=True); json.dump(X, open(D + '/chosen.json', 'w'))
for k, v in X.items():
    p = f'{D}/wav/{k}.wav'; name, at, size, how = v['at']
    if os.path.exists(p): continue
    b = subprocess.run(['curl', '-s', '-L', '--retry', '5', '-A', 'dataset-fetch/1.0', '-r', f'{at}-{at + size + 400}', f'https://zenodo.org/api/records/4060432/files/{name}/content'], capture_output=True, check=True).stdout
    if b[:4] != b'PK\x03\x04': print('not found', k); continue
    a, e = struct.unpack_from('<HH', b, 26); r = b[30 + a + e:30 + a + e + size]; r = zlib.decompress(r, -15) if how == 8 else r
    if r[:4] == b'RIFF': open(p, 'wb').write(r)
print(len(os.listdir(D + '/wav')), 'recordings')
