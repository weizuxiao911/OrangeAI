#!/usr/bin/env bash
# 把帧序列合成为 MP4，可选配背景音乐循环。
#
# 用法:
#   encode.sh <frames_dir> <out.mp4> [--fps 25] [--bgm bgm.wav] [--loop 24]
#             [--width 1920] [--height 1080] [--crf 18]
#
# --loop  循环长度（秒），应取音乐的小节边界；省略则用整段 bgm。
set -euo pipefail

DIR="${1:?frames dir}"; OUT="${2:?out mp4}"; shift 2
FPS=25; BGM=""; LOOP=0; W=1920; H=1080; CRF=18
while [ $# -gt 0 ]; do
  case "$1" in
    --fps) FPS="$2"; shift 2;;
    --bgm) BGM="$2"; shift 2;;
    --loop) LOOP="$2"; shift 2;;
    --width) W="$2"; shift 2;;
    --height) H="$2"; shift 2;;
    --crf) CRF="$2"; shift 2;;
    *) echo "unknown arg $1" >&2; exit 2;;
  esac
done

FIRST=$(ls "$DIR"/f-*.png | head -1)
START=$(basename "$FIRST" .png | sed 's/^f-//' | sed 's/^0*//')
START=$(( ${START:-0} ))
COUNT=$(ls "$DIR"/f-*.png | wc -l | tr -d ' ')
DUR=$(python3 -c "print($COUNT / $FPS)")

VENC=(-c:v libx264 -preset medium -crf "$CRF" -pix_fmt yuv420p)
VS=(-vf "scale=${W}:${H}:flags=lanczos")

if [ -z "$BGM" ]; then
  ffmpeg -y -loglevel error -framerate "$FPS" -start_number "$START" -i "$DIR/f-%04d.png" \
    "${VS[@]}" "${VENC[@]}" "$OUT"
else
  [ "$LOOP" = "0" ] && LOOP=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$BGM")
  REPEAT=$(python3 -c "import math; print(math.ceil($DUR / $LOOP))")
  SIZE=$(python3 -c "print(int($LOOP * 44100))")
  OUTAT=$(python3 -c "print(max(0, $DUR - 1.4))")
  ffmpeg -y -loglevel error -framerate "$FPS" -start_number "$START" -i "$DIR/f-%04d.png" -i "$BGM" \
    -filter_complex "[0:v]scale=${W}:${H}:flags=lanczos[v];[1:a]aresample=44100,atrim=0:${LOOP},asetpts=PTS-STARTPTS,aloop=loop=${REPEAT}:size=${SIZE},afade=t=in:st=0:d=0.6,afade=t=out:st=${OUTAT}:d=1.4,atrim=0:${DUR}[a]" \
    -map "[v]" -map "[a]" "${VENC[@]}" -c:a aac -b:a 192k "$OUT"
fi

ffprobe -v error -show_entries format=duration -show_entries stream=codec_type,width,height -of csv=p=0 "$OUT"
