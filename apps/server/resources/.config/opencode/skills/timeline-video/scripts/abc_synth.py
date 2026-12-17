#!/usr/bin/env python3
"""ABC 子集合成器：把 ABC 乐谱写成立体声 WAV，并打印每小节 RMS。

支持的子集:
  头部   X T M L Q K
  声部   V:NAME inst=... gain=...（role= 等其它属性忽略）
  音符   C D E（中央八度）· c d e（高八度）· , 降低 · ' 升高
  升降   ^ ^^ _ __ =；调号由 K: 决定，[K:...] 中途变调
  时值   2 · /2 · 3/2 · //；默认取 L:
  休止   z · Z（多小节，Z4 = 4 小节）
  和弦   [CEG] · 小节线 | |: :| · 装饰 !...! 忽略 · 连音线 - 忽略

不支持的（会被忽略）: 重复记号的实际重复、连音线的延长、装饰的渐变细节。

用法:
  python3 abc_synth.py score.abc out.wav [--gain 0.9] [--rms]
"""
import argparse
import re
import wave

import numpy as np

SEMI = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
SHARP_ORDER = ["F", "C", "G", "D", "A", "E", "B"]
FLAT_ORDER = ["B", "E", "A", "D", "G", "C", "F"]
KEY_SIG = {
    "C": [], "G": [("F", 1)], "D": [("F", 1), ("C", 1)], "A": [("F", 1), ("C", 1), ("G", 1)],
    "E": [("F", 1), ("C", 1), ("G", 1), ("D", 1)], "F": [("B", -1)],
    "Bb": [("B", -1), ("E", -1)], "Eb": [("B", -1), ("E", -1), ("A", -1)],
}
DYN = {"pp": 0.35, "p": 0.5, "mp": 0.65, "mf": 0.8, "f": 1.0, "ff": 1.25}
MINOR_TO_MAJOR = {"m": {"A": "C", "E": "G", "B": "D", "D": "F", "G": "Bb", "C": "Eb", "F": "Ab"}}


def key_signature(key: str):
    key = key.strip()
    if len(key) > 1 and key.endswith("m") and key[:-1] in MINOR_TO_MAJOR["m"]:
        key = MINOR_TO_MAJOR["m"][key[:-1]]
    return dict(KEY_SIG.get(key, []))


def parse_len(s: str, i: int):
    num = ""
    while i < len(s) and s[i].isdigit():
        num += s[i]
        i += 1
    if i < len(s) and s[i] == "/":
        i += 1
        den = ""
        while i < len(s) and s[i].isdigit():
            den += s[i]
            i += 1
        return (int(num) if num else 1) / (int(den) if den else 2), i
    return (int(num) if num else 1), i


def parse_abc(text: str):
    """返回 (bpm, voices, key_timeline)，声音里是 (start_whole, dur_whole, midi, inst, gain, bar)。"""
    bpm, unit, meter = 120.0, (1, 8), (4, 4)
    voices, key_changes = {}, [(0, "C")]
    cur = None
    cur_key = "C"

    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("%"):
            continue
        if len(line) > 1 and line[1] == ":" and line[0] in "XTLMQK":
            val = line[2:].strip()
            if line[0] == "Q":
                m = re.search(r"=\s*(\d+)", val)
                if m:
                    bpm = float(m.group(1))
            elif line[0] == "L":
                a, b = val.split("/")
                unit = (int(a), int(b))
            elif line[0] == "M":
                a, b = val.split("/")
                meter = (int(a), int(b))
            elif line[0] == "K":
                cur_key = val
                key_changes.append((0, val))
            continue
        if line.startswith("V:"):
            attrs = dict(re.findall(r"(\w+)=(\S+)", line))
            name = line[2:].split()[0]
            cur = voices.setdefault(name, {
                "inst": attrs.get("inst", "piano"),
                "gain": float(attrs.get("gain", 1.0)),
                "dyn": 1.0,
                "events": [], "cursor": 0.0, "bar": 0,
            })
            continue
        if cur is None:
            continue

        i = 0
        acc = 0
        while i < len(line):
            c = line[i]
            if c == "!":
                j = line.find("!", i + 1)
                mark = line[i + 1:j if j > 0 else len(line)].strip("()")
                if mark in DYN:
                    cur["dyn"] = DYN[mark]
                i = len(line) if j < 0 else j + 1
            elif c == "[":
                j = line.find("]", i)
                inner = line[i + 1:j]
                if re.match(r"^[A-Za-z]:", inner):
                    if inner[0] == "K":
                        cur_key = inner[2:]
                        key_changes.append((cur["bar"], cur_key))
                else:
                    length, _ = parse_len(line, j + 1)
                    for tok in re.findall(r"[\^_=]*[A-Ga-g][,']*", inner):
                        acc2 = 0
                        while tok and tok[0] in "^_=":
                            acc2 += {"^": 1, "_": -1, "=": 0}[tok[0]]
                            tok = tok[1:]
                        letter = tok[0]
                        octv = sum(1 if ch == "'" else -1 for ch in tok[1:])
                        midi = 60 + SEMI[letter.upper()] + 12 * octv + (12 if letter.islower() else 0)
                        cur["events"].append([cur["cursor"], length, midi, cur["inst"], cur["gain"] * cur["dyn"], cur["bar"], letter.upper(), acc2])
                    cur["cursor"] += length
                i = j + 1
            elif c in " \t":
                i += 1
            elif c == "|":
                cur["bar"] += 1
                i += 1
            elif c == ":":
                i += 1
            elif c == "-":
                i += 1
            elif c in "^_=":
                acc += {"^": 1, "_": -1, "=": 0}[c]
                i += 1
            elif c == "z":
                n, i = parse_len(line, i + 1)
                cur["cursor"] += n
            elif c == "Z":
                j = i + 1
                num = ""
                while j < len(line) and line[j].isdigit():
                    num += line[j]
                    j += 1
                bars = int(num) if num else 1
                bar_units = meter[0] * (4 / meter[1]) / (4 * unit[0] / unit[1])
                cur["cursor"] += bars * bar_units
                i = j
            elif c.upper() in SEMI:
                letter = c.upper()
                octv = 0
                j = i + 1
                while j < len(line) and line[j] in ",'":
                    octv += 1 if line[j] == "'" else -1
                    j += 1
                n, j = parse_len(line, j)
                midi = 60 + SEMI[letter] + 12 * octv + (12 if c.islower() else 0)
                cur["events"].append([cur["cursor"], n, midi, cur["inst"], cur["gain"] * cur["dyn"], cur["bar"], letter, acc])
                cur["cursor"] += n
                acc = 0
                i = j
            else:
                i += 1

    # 调号：按小节解析
    changes = sorted(key_changes, key=lambda p: p[0])
    for v in voices.values():
        for ev in v["events"]:
            start, dur, midi, inst, gain, bar, letter, acc = ev
            key = "C"
            for b, k in changes:
                if b <= bar:
                    key = k
            sig = {} if inst == "drums" else key_signature(key)   # 鼓不走调号
            ev[2] = midi + sig.get(letter, 0) + acc
    return bpm, unit, voices


def synth_note(freq: float, dur: float, sr: int, inst: str) -> np.ndarray:
    n = max(1, int(dur * sr))
    t = np.arange(n) / sr
    if inst in ("pad", "warmpad", "strings", "violins", "violas", "celli", "basses", "lowstr", "horn", "brass"):
        env = np.minimum(1, t / 0.25) * np.exp(-t * 0.35)
        w = (np.sin(2 * np.pi * freq * t) + 0.4 * np.sin(4 * np.pi * freq * t)
             + 0.2 * np.sin(6 * np.pi * freq * t))
    elif inst in ("pluck", "synpluck", "pizz", "harp", "guitar", "uke", "stacc", "marimba", "kalimba", "vibes"):
        env = np.exp(-t * 9)
        w = (np.sin(2 * np.pi * freq * t) + 0.5 * np.sin(4 * np.pi * freq * t)
             + 0.25 * np.sin(6 * np.pi * freq * t))
    elif inst in ("bass", "synbass", "sinebass", "sub808"):
        env = np.minimum(1, t / 0.01) * np.exp(-t * 1.8)
        w = np.sin(2 * np.pi * freq * t) + 0.3 * np.sin(4 * np.pi * freq * t)
    elif inst in ("supersaw", "saw", "sqlead", "chip", "tri", "clav"):
        env = np.minimum(1, t / 0.01) * np.exp(-t * 1.2)
        w = 2 * ((freq * t) % 1.0) - 1
    else:  # piano / rhodes / epiano / bell / glock / glass / flute …
        env = np.exp(-t * 2.2) * np.minimum(1, t / 0.004)
        w = (np.sin(2 * np.pi * freq * t) + 0.45 * np.sin(4 * np.pi * freq * t)
             + 0.22 * np.sin(6 * np.pi * freq * t) + 0.1 * np.sin(8 * np.pi * freq * t))
    return w * env


def synth_drum(midi: int, sr: int, rng) -> np.ndarray:
    pc = midi % 12
    if pc == 0:  # 底鼓
        n = int(0.22 * sr); t = np.arange(n) / sr
        return np.sin(2 * np.pi * (52 + 90 * np.exp(-t * 28)) * t) * np.exp(-t * 15)
    if pc == 2:  # 军鼓
        n = int(0.18 * sr); t = np.arange(n) / sr
        return (rng.normal(0, 0.5, n) + 0.4 * np.sin(2 * np.pi * 190 * t)) * np.exp(-t * 22)
    if pc == 6:  # 闭镲
        n = int(0.05 * sr); t = np.arange(n) / sr
        return rng.normal(0, 0.35, n) * np.exp(-t * 90)
    if pc == 10:  # 开镲
        n = int(0.25 * sr); t = np.arange(n) / sr
        return rng.normal(0, 0.3, n) * np.exp(-t * 14)
    if pc == 1:  # 吊镲
        n = int(0.6 * sr); t = np.arange(n) / sr
        return rng.normal(0, 0.3, n) * np.exp(-t * 5)
    n = int(0.2 * sr); t = np.arange(n) / sr  # 桶鼓
    return np.sin(2 * np.pi * (140 + 120 * np.exp(-t * 18)) * t) * np.exp(-t * 12)


def render(text: str, sr: int = 44100, gain: float = 0.9):
    bpm, unit, voices = parse_abc(text)
    whole = 4 * 60 / bpm          # 一个全音符的秒数
    upw = unit[0] / unit[1]       # 一个 L 单位等于几个全音符
    total = 0.0
    for v in voices.values():
        total = max(total, v["cursor"] * upw * whole)
    n = int((total + 2.0) * sr)
    mix = np.zeros(n)
    rng = np.random.default_rng(7)
    for v in voices.values():
        for start, dur, midi, inst, g, bar, letter, acc in v["events"]:
            s = int(start * upw * whole * sr)
            d = dur * upw * whole
            if inst == "drums":
                seg = synth_drum(midi, sr, rng)
            else:
                seg = synth_note(440.0 * 2 ** ((midi - 69) / 12), d, sr, inst)
            e = min(n, s + len(seg))
            if s < n:
                mix[s:e] += g * seg[: e - s]
    fade = int(0.6 * sr)
    mix[:fade] *= np.linspace(0, 1, fade)
    mix[-fade:] *= np.linspace(1, 0, fade)
    peak = np.max(np.abs(mix)) or 1
    mix = mix / peak * gain
    stereo = np.stack([mix, np.roll(mix, int(0.006 * sr))], axis=1)
    return stereo, bpm, unit, total


def rms_per_bar(stereo: np.ndarray, sr: int, bpm: float, meter=(4, 4)) -> None:
    mono = stereo.mean(axis=1)
    bar = meter[0] * 60 / bpm
    print("bar   t(s)      RMS(dB)")
    k = 0
    while True:
        a, b = int(k * bar * sr), int((k + 1) * bar * sr)
        if a >= len(mono):
            break
        seg = mono[a:b]
        r = float(np.sqrt((seg ** 2).mean()))
        print(f"{k + 1:3d}  {k * bar:6.2f}   {20 * np.log10(r + 1e-9):6.1f}")
        k += 1


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("abc")
    ap.add_argument("out")
    ap.add_argument("--sr", type=int, default=44100)
    ap.add_argument("--gain", type=float, default=0.9)
    ap.add_argument("--rms", action="store_true")
    args = ap.parse_args()

    text = open(args.abc, encoding="utf-8").read()
    stereo, bpm, unit, total = render(text, args.sr, args.gain)
    pcm = (np.clip(stereo, -1, 1) * 32767).astype(np.int16)
    with wave.open(args.out, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(args.sr)
        w.writeframes(pcm.tobytes())
    print(f"{args.out}  {total:.2f}s  bpm={bpm:g}")
    if args.rms:
        rms_per_bar(stereo, args.sr, bpm)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
