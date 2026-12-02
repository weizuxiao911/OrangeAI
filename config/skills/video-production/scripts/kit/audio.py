"""音频：口播按时间轴排布 + 程序化氛围底 + 输出 48k 立体声。"""
import json
import os
import sys
import wave

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
WS = os.environ.get("VIDEO_PROJECT") or os.path.dirname(HERE)
SR = 48000


def read_wav(path):
    """用 ffmpeg 解码任意 wav（含 float32）为 48k 单声道 float。"""
    import subprocess
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", path, "-f", "s16le", "-ac", "1", "-ar", str(SR), "-"],
        capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0


def resample(x, sr_in, sr_out=SR):
    if sr_in == sr_out:
        return x
    n_out = int(len(x) * sr_out / sr_in)
    idx = np.linspace(0, len(x) - 1, n_out)
    return np.interp(idx, np.arange(len(x)), x).astype(np.float32)


def pad_bed(total, sr=SR):
    """温暖氛围底：缓慢和弦 + 低频 + 轻噪声。"""
    rng = np.random.default_rng(7)
    n = int(total * sr)
    t = np.arange(n) / sr
    out = np.zeros(n, dtype=np.float32)

    # 和弦进行（频率 Hz），四小节循环，缓慢交叉淡化
    chords = [
        [130.81, 164.81, 196.00, 246.94],  # Cmaj7
        [87.31, 130.81, 174.61, 220.00],   # Fmaj7
        [110.00, 164.81, 220.00, 261.63],  # Am7
        [98.00, 146.83, 196.00, 246.94],   # G
    ]
    bar = 8.0
    for i in range(int(total / bar) + 2):
        t0 = i * bar
        ch = chords[i % len(chords)]
        seg_n = int(bar * sr)
        idx0 = int(t0 * sr)
        idx1 = min(n, idx0 + seg_n)
        if idx0 >= n:
            break
        tt = np.arange(idx1 - idx0) / sr
        env = np.minimum(1, tt / 2.2) * np.minimum(1, (bar - tt) / 2.2)
        env = np.clip(env, 0, 1) ** 1.5
        for k, f in enumerate(ch):
            vib = 1 + 0.0015 * np.sin(2 * np.pi * 0.13 * tt + k)
            ph = 2 * np.pi * f * vib * tt
            tone = np.sin(ph) * 0.5 + np.sin(2 * ph) * 0.12 + np.sin(3 * ph) * 0.05
            out[idx0:idx1] += (tone * env * (0.05 / (k + 1))).astype(np.float32)
    # 低频铺垫
    out += (np.sin(2 * np.pi * 65.4 * t) * 0.012 * (0.6 + 0.4 * np.sin(2 * np.pi * 0.05 * t))).astype(np.float32)
    # 空气声
    noise = rng.normal(0, 1, n).astype(np.float32)
    # 简易低通
    b = np.ones(24, dtype=np.float32) / 24
    noise = np.convolve(noise, b, mode="same")
    out += noise * 0.006 * (0.5 + 0.5 * np.sin(2 * np.pi * 0.02 * t))
    # 整体淡入淡出
    fade = int(3 * sr)
    out[:fade] *= np.linspace(0, 1, fade)
    out[-fade:] *= np.linspace(1, 0, fade)
    return out


def main():
    import timeline
    _, scenes, total = timeline.load()
    n = int(total * SR)
    voice = np.zeros(n, dtype=np.float32)

    for sc in scenes:
        for ln in sc["lines"]:
            path = os.path.join(WS, ".tmp", "tts", ln["file"])
            x = read_wav(path)
            i0 = int(ln["start"] * SR)
            i1 = min(n, i0 + len(x))
            voice[i0:i1] += x[: i1 - i0]

    # 口播动态：轻微压缩 + 归一
    peak = np.max(np.abs(voice)) or 1.0
    voice = voice / peak * 0.92
    # 简易软压缩
    voice = np.tanh(voice * 1.15) / np.tanh(1.15)

    bed = pad_bed(total)
    bed = bed / (np.max(np.abs(bed)) or 1.0) * 0.10

    mix = voice + bed
    # 侧链式让位：口播区间压低氛围
    env = np.abs(voice)
    win = int(0.35 * SR)
    kernel = np.ones(win, dtype=np.float32) / win
    env = np.convolve(env, kernel, mode="same")
    duck = 1.0 - 0.55 * np.clip(env / (np.max(env) or 1), 0, 1)
    mix = voice + bed * duck

    mix = mix / (np.max(np.abs(mix)) or 1.0) * 0.95
    # 立体声：轻微宽度
    left = mix
    right = np.concatenate([np.zeros(int(0.008 * SR), dtype=np.float32), mix[: -int(0.008 * SR)]]) * 0.98
    stereo = np.stack([left, right], axis=1)
    pcm = (np.clip(stereo, -1, 1) * 32767).astype(np.int16)

    vpath = os.path.join(WS, ".tmp", "voice.wav")
    with wave.open(vpath, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((np.clip(np.stack([voice, voice], axis=1), -1, 1) * 32767).astype(np.int16).tobytes())

    out_path = os.path.join(WS, ".tmp", "mix.wav")
    with wave.open(out_path, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    print("audio ->", out_path, "%.1fs" % total)


if __name__ == "__main__":
    main()
