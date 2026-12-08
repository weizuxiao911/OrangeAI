#!/usr/bin/env bash
# B站素材解析：check / info / fetch / frames
set -euo pipefail

json() { printf '%s\n' "$1"; }
NULL="${TMPDIR:-.tmp}/bili-null"; mkdir -p "$(dirname "$NULL")"; : > "$NULL"

cmd="${1:-}"; shift || true

if [ "$cmd" = "check" ]; then
  if command -v yt-dlp >"$NULL" 2>&1; then
    json "{\"ready\":true,\"yt_dlp\":\"$(command -v yt-dlp)\",\"ffmpeg\":\"$(command -v ffmpeg || echo missing)\"}"
    exit 0
  fi
  json '{"ready":false,"missing":["yt-dlp"],"next_action":"brew install yt-dlp"}'
  exit 2
fi

URL=""; OUT=""; EVERY=4; COOKIES=""
while [ $# -gt 0 ]; do
  case "$1" in
    --out) OUT="$2"; shift 2 ;;
    --every) EVERY="$2"; shift 2 ;;
    --cookies-from-browser) COOKIES="$2"; shift 2 ;;
    http*) URL="$1"; shift ;;
    *) shift ;;
  esac
done

[ -z "$URL" ] && { json '{"status":"error","message":"缺少链接"}'; exit 4; }
case "$URL" in
  *b23.tv*) URL="$(curl -sIL -o "$NULL" -w '%{url_effective}' "$URL")" ;;
esac
CK=(); [ -n "$COOKIES" ] && CK=(--cookies-from-browser "$COOKIES")

case "$cmd" in
  info)
    yt-dlp --no-warnings --skip-download --dump-single-json "${CK[@]}" "$URL" \
      | python3 -c 'import json,sys;d=json.load(sys.stdin);print(json.dumps({k:d.get(k) for k in ("title","uploader","duration","upload_date","view_count","like_count","description","webpage_url")},ensure_ascii=False))'
    ;;
  fetch)
    OUT="${OUT:-$PWD/bili}"; mkdir -p "$OUT"
    yt-dlp -q -f "bv*[height<=1080]+ba/b[height<=1080]" --merge-output-format mp4 \
      --write-info-json --write-thumbnail --convert-thumbnails jpg \
      --write-subs --sub-langs "zh-CN,zh-Hans,ai-zh" --convert-subs srt \
      "${CK[@]}" -o "$OUT/%(title).60s [%(id)s].%(ext)s" "$URL"
    python3 - "$OUT" <<'PYEOF'
import glob, json, os, sys
out = sys.argv[1]
infos = sorted(glob.glob(os.path.join(out, "*.info.json")), key=os.path.getmtime)
if not infos:
    print(json.dumps({"status": "error", "message": "未找到 info.json"}, ensure_ascii=False)); sys.exit(1)
d = json.load(open(infos[-1], encoding="utf-8"))
meta = {k: d.get(k) for k in ("id","title","uploader","duration","upload_date","view_count","like_count","description","webpage_url","thumbnail")}
json.dump(meta, open(os.path.join(out, "meta.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=2)
files = [os.path.basename(p) for p in glob.glob(os.path.join(out, "*")) if not p.endswith(".json")]
print(json.dumps({"status":"ok","title":meta.get("title"),"uploader":meta.get("uploader"),"duration":meta.get("duration"),"output_dir":out,"files":files}, ensure_ascii=False))
PYEOF
    ;;
  frames)
    SRC="$URL"; OUT="${OUT:-$PWD/frames}"; mkdir -p "$OUT"
    if printf '%s' "$SRC" | grep -q '^http'; then
      TMP="$OUT/.src"; mkdir -p "$TMP"
      yt-dlp -q -f "b[height<=720]/bv*[height<=720]+ba" "${CK[@]}" -o "$TMP/v.%(ext)s" "$SRC"
      SRC="$(ls "$TMP"/v.* | head -1)"
    fi
    ffmpeg -v error -y -i "$SRC" -vf "fps=1/$EVERY,scale=480:-1" "$OUT/f_%03d.jpg"
    python3 - "$OUT" <<'PYEOF'
import glob, os, sys
from PIL import Image
out = sys.argv[1]
fs = sorted(glob.glob(os.path.join(out, "f_*.jpg")))
if not fs: sys.exit(1)
ims = [Image.open(f) for f in fs[:12]]
w, h = ims[0].size
cols = 4; rows = (len(ims) + cols - 1) // cols
sheet = Image.new("RGB", (w * cols, h * rows), (0, 0, 0))
for i, im in enumerate(ims):
    sheet.paste(im, ((i % cols) * w, (i // cols) * h))
sheet.save(os.path.join(out, "contact.png"))
print(os.path.join(out, "contact.png"))
PYEOF
    ;;
  *)
    json '{"status":"error","message":"用法: bili.sh check|info|fetch|frames <链接> [--out DIR] [--every N]"}'; exit 4 ;;
esac
