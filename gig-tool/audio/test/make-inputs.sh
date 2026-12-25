#!/bin/bash
# PNS (random noise bands) is off except in aac_frag.mp4: two decoders never agree on random noise.
# make-inputs.sh AUDIO_DIR OUT_DIR : short test recordings in every format a phone might hand over.
# Opus references use libopus, as browsers do: ffmpeg's own decoder differs in speech mode.
set -e; A=$1; O=$2; mkdir -p "$O"; cd "$O"; F="ffmpeg -v error -y -threads 2"
s() { ls "$A"/*__00_release.mp3 | sed -n "$1p"; }
[ -f src.wav ] || $F -ss 20 -t 50 -i "$(s 1)" -ss 30 -t 50 -i "$(s 3)" -ss 10 -t 35 -i "$(s 5)" -filter_complex "[0][1][2]concat=n=3:v=0:a=1,volume=-3dB" -ar 48000 src.wav
M="-metadata creation_time=2026-05-02T20:04:10Z"
$F -i src.wav -ac 1 -c:a aac -aac_pns 0 -b:a 64k $M aac_mono48_end.m4a
$F -i src.wav -ar 44100 -c:a aac -aac_pns 0 -b:a 160k -movflags +faststart $M aac_st44_start.m4a
$F -i src.wav -ar 44100 -c:a aac -b:a 128k -movflags frag_keyframe+empty_moov -frag_duration 1000000 $M aac_frag.mp4
$F -i src.wav -f lavfi -i testsrc=s=640x360:r=30 -map 1:v -map 0:a -shortest -c:v libx264 -preset ultrafast -b:v 4M -c:a aac -aac_pns 0 -b:a 128k $M video.mov
$F -ss 7.3 -i aac_st44_start.m4a -c copy trimmed.m4a
$F -i src.wav -ar 44100 -c:a alac alac16.m4a
$F -i src.wav -c:a alac -sample_fmt s32p alac24.m4a
$F -i src.wav -c:a pcm_s16le pcm.mov
$F -i src.wav -c:a pcm_s24le wav24.wav
$F -i src.wav -c:a pcm_f32le -ac 1 wavf32.wav
$F -i src.wav -ar 44100 -c:a libmp3lame -b:a 128k cbr.mp3
$F -i src.wav -ar 44100 -c:a libmp3lame -q:a 3 vbr.mp3
$F -i src.wav -ar 44100 -c:a libmp3lame -b:a 128k -write_xing 0 plain.mp3
$F -i src.wav -ar 22050 -ac 1 -c:a libmp3lame -b:a 48k low.mp3
$F -i src.wav -c:a libopus -b:a 96k opus.webm
$F -i src.wav -ac 1 -c:a libopus -b:a 48k opus.ogg
$F -i src.wav -c:a libopus -b:a 96k opus.mp4
$F -i src.wav -ar 44100 -c:a libvorbis -q:a 4 vorbis.ogg
$F -i src.wav -t 60 -c:a flac lossless.flac
for f in *.*; do case $f in src.wav|*.f32) ;; *) d=; case $f in opus.*) d="-c:a libopus";; esac; $F $d -i "$f" -map 0:a:0 -f f32le -c:a pcm_f32le "$f.f32";; esac; done
