#!/bin/bash
# make-gig.sh AUDIO_DIR OUT_DIR : a pretend phone recording. Songs at different levels, dulled and
# boomy like a room, crowd noise between, one song that swells, one that's clipped. Writes gig.wav, gig-mono.wav, songs.json
set -e; A=$1; O=$2; mkdir -p "$O"; cd "$O"; L=${3:-55}
ls "$A"/*__00_release.mp3 | head -6 > list
room="equalizer=f=160:t=o:w=1.2:g=7,lowpass=f=9000:p=1,aecho=0.8:0.5:43|71:0.25|0.18"
lv=(-14 -24 -8 -19 "eval" 9); in=(); fc=""; cat=""; i=0
while read -r f; do in+=(-ss 25 -t "$L" -i "$f")
  if [ "${lv[$i]}" = eval ]; then v="volume='0.08+0.25*t/$L':eval=frame"; else v="volume=${lv[$i]}dB"; fi
  c=""; [ $i = 5 ] && c=",aformat=s16,aformat=fltp:48000"
  fc+="[$i]$room,$v$c,aformat=fltp:48000:stereo[s$i];anoisesrc=d=8:c=pink:a=0.05:r=48000:s=$i,tremolo=f=7:d=0.5,aformat=fltp:48000:stereo[n$i];"; cat+="[n$i][s$i]"; i=$((i+1)); done < list
ffmpeg -v error -y "${in[@]}" -filter_complex "$fc${cat}concat=n=12:v=0:a=1" -c:a pcm_s16le gig.wav
ffmpeg -v error -y -i gig.wav -ac 1 gig-mono.wav
python3 -c "
import json;L=$L
print(json.dumps([{'title':t,'start':8+i*(8+L),'end':(i+1)*(8+L)} for i,t in enumerate(['level','quiet one','loud / one','quieter: \"two\"','swells','clipped é'])]))" > songs.json
