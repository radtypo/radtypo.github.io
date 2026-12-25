"""example.mp3 for the page: public versions of four songs through a rough phone-like chain. Usage: make-example-audio.py AUDIO_DIR"""
import os, subprocess, sys
W = sys.argv[1]; pick = lambda s, k: os.path.join(W, next(f for f in sorted(os.listdir(W)) if f.startswith(s + '__') and k in f))
songs = [pick('frontal-lobe-fritz', '02_mix'), pick('muriel', '01_demo'), pick('liminal-depths', 'rehearsal'), pick('force-of-habit', '03_demo')]
inp, fc = [], ''
for i, d in enumerate([14, 9, 16, 0.5, 10]): fc += f'anoisesrc=d={d}:c=pink:a=0.1:r=22050:s={i+3},tremolo=f=5:d=0.7,bandpass=f=900:w=1200[g{i}];'
for i, s in enumerate(songs):
    inp += ['-i', s]; fc += f'[{i}:a]aresample=22050,aformat=channel_layouts=mono,silenceremove=start_periods=1:start_threshold=-45dB,loudnorm=I=-18:TP=-3,aresample=22050[m{i}];'
fc += '[g0]' + ''.join(f'[m{i}][g{i+1}]' for i in range(4)) + 'concat=n=9:v=0:a=1,bass=g=8:f=120,aecho=0.8:0.5:37|61:0.35|0.22,highpass=f=80,lowpass=f=7500,acompressor=threshold=-20dB:ratio=4,volume=6dB,alimiter=limit=0.8[o]'
subprocess.run(['ffmpeg', '-v', 'error', '-y', *inp, '-filter_complex', fc, '-map', '[o]', '-b:a', '40k', '-ar', '22050', '-ac', '1', '-map_metadata', '-1', os.path.join(os.path.dirname(__file__), '..', 'example.mp3')], check=True)
