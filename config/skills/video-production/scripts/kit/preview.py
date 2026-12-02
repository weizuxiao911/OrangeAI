"""快速预览：渲染指定场景的若干帧为 PNG。"""
import os
import sys

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
WS = os.environ.get("VIDEO_PROJECT") or os.path.dirname(HERE)

import render
import scenes as S

W, H = 1920, 1080

FAKE = {
    "s1_hook": [0.55 + i * 4.4 for i in range(6)],
    "s2_reveal": [0.55 + i * 4.4 for i in range(5)],
    "s3_delivery": [0.55 + i * 4.4 for i in range(8)],
    "s4_experts": [0.55 + i * 4.4 for i in range(6)],
    "s5_connect": [0.55 + i * 4.4 for i in range(5)],
    "s6_schedule": [0.55 + i * 4.4 for i in range(5)],
    "s7_assets": [0.55 + i * 4.4 for i in range(5)],
    "s8_outro": [0.55 + i * 4.4 for i in range(4)],
    "s9_case": [0.55 + i * 3.6 for i in range(6)],
}


def main():
    sid = sys.argv[1]
    times = [float(x) for x in sys.argv[2:]]
    starts = FAKE[sid]
    sc = {"id": sid, "start": 0.0, "dur": starts[-1] + 6.2,
          "lines": [{"text": "", "start": s, "rel": s, "dur": 4.2} for s in starts]}
    os.makedirs(os.path.join(WS, ".tmp", "prev"), exist_ok=True)
    for t in times:
        img = Image.new("RGBA", (W, H), (0, 0, 0, 255))
        fn = getattr(S, sid)
        fn(img, t, sc)
        p = os.path.join(WS, ".tmp", "prev", "%s_%05.1f.png" % (sid, t))
        img.convert("RGB").save(p)
        print(p)


if __name__ == "__main__":
    main()
