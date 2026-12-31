"""Speak a script with a Supertonic voice (called by src/tts/supertonic.ts; runs on this machine, free).

    python supertonic.py request.json

request.json: {"sentences": [...], "voice": "F1" | "M3", "speed": 1.0, "out": "file.wav"}

F voices: one take per sentence with a set pause after each. M voices: sentences are spoken in flowing
groups, the liveliest of several takes is kept (widest pitch range), pauses between sentences are
lengthened, then Praat widens the pitch movement and slows the voice a little.
"""
import json
import os
import sys

# This file shares its name with the package it imports: keep its own folder off the import path.
sys.path = [p for p in sys.path if os.path.abspath(p or ".") != os.path.dirname(os.path.abspath(__file__))]

import numpy as np
import parselmouth
import soundfile as sf
from parselmouth.praat import call
from supertonic import TTS

TAKES = 8
PITCH_WIDEN = 1.3
SLOW_DOWN = 1.10


def trim(x, sr):
    k = np.where(np.abs(x) > 0.012 * np.abs(x).max())[0]
    x = x[max(0, k[0] - int(0.02 * sr)) : k[-1] + int(0.07 * sr)].copy()
    f = int(0.012 * sr)
    x[:f] *= np.linspace(0, 1, f)
    x[-f:] *= np.linspace(1, 0, f)
    return x


def silence(sec, sr):
    return np.zeros(int(sec * sr), np.float32)


def pitch_range(x, sr):
    """Semitones between the 5th and 95th percentile of the voice's pitch."""
    f = parselmouth.Sound(x.astype(np.float64), sr).to_pitch(0.01, 70, 320).selected_array["frequency"]
    f = f[f > 0]
    if len(f) < 10:
        return 0.0
    s = 12 * np.log2(f / np.median(f))
    return float(np.percentile(s, 95) - np.percentile(s, 5))


def groups(sentences):
    """Up to 3 sentences, about 200 characters, per flowing take."""
    out = []
    for s in sentences:
        if out and len(out[-1]) < 3 and sum(map(len, out[-1])) + len(s) <= 200:
            out[-1].append(s)
        else:
            out.append([s])
    return out


def lengthen_pauses(x, sr, sentences):
    """Stretch the silence at each sentence end inside a group, found near where the text says it is."""
    h = int(0.01 * sr)
    rms = np.array([np.sqrt(np.mean(x[i : i + h] ** 2)) for i in range(0, len(x) - h, h)])
    quiet = rms < 0.03 * rms.max()
    runs, start = [], None
    for i, q in enumerate(list(quiet) + [False]):
        if q and start is None:
            start = i
        elif not q and start is not None:
            if start > 0 and i - start >= 5:
                runs.append((start, i))
            start = None
    total, done, pos, out = sum(map(len, sentences)), 0, 0, []
    for s in sentences[:-1]:
        done += len(s)
        expected = done / total * len(x) / h
        free = [r for r in runs if r[0] * h > pos]
        if not free:
            break
        # A long silence close to the expected spot: each second away costs as much as 0.25s of length.
        a, b = max(free, key=lambda r: ((r[1] - r[0]) - 0.25 * abs((r[0] + r[1]) / 2 - expected)))
        if abs((a + b) / 2 - expected) * h / sr > 1.5:
            continue
        mid = (a + b) // 2 * h
        want = 0.6 if s.endswith("?") else 0.5
        out += [x[pos:mid], silence(max(0.0, want - (b - a) * h / sr), sr)]
        pos = mid
    return np.concatenate(out + [x[pos:]])


def widen_and_slow(x, sr):
    s = parselmouth.Sound(x.astype(np.float64), sr)
    m = call(s, "To Manipulation", 0.01, 70, 320)
    p = call(m, "Extract pitch tier")
    n = call(p, "Get number of points")
    pts = [(call(p, "Get time from index", i), call(p, "Get value at index", i)) for i in range(1, n + 1)]
    if not pts:
        return x
    med = float(np.median([v for _, v in pts]))
    call(p, "Remove points between", 0, s.duration)
    for t, v in pts:
        call(p, "Add point", t, float(np.clip(med * 1.03 * (v / med) ** PITCH_WIDEN, 75, 330)))
    call([m, p], "Replace pitch tier")
    d = call("Create DurationTier", "d", 0, s.duration)
    call(d, "Add point", s.duration / 2, SLOW_DOWN)
    call([m, d], "Replace duration tier")
    return call(m, "Get resynthesis (overlap-add)").values[0].astype(np.float32)


def main():
    with open(sys.argv[1], encoding="utf-8") as f:
        req = json.load(f)
    tts = TTS(auto_download=True)
    sr = tts.sample_rate
    style = tts.get_voice_style(voice_name=req["voice"])

    def say(text, steps, speed):
        w, _ = tts.synthesize(text, voice_style=style, lang="en", total_steps=steps, speed=speed, max_chunk_length=400)
        return trim(np.asarray(w, dtype=np.float32).reshape(-1), sr)

    parts = []
    if req["voice"].startswith("F"):
        for s in req["sentences"]:
            parts += [say(s, 16, req["speed"]), silence(0.75 if s.endswith("?") else 0.6, sr)]
        x = np.concatenate(parts[:-1])
    else:
        for g in groups(req["sentences"]):
            takes = [say(" ".join(g), 12, 1.05 * req["speed"]) for _ in range(TAKES)]
            usual = np.median([len(t) for t in takes])
            # A take much longer or shorter than the rest has usually skipped or repeated a word.
            ok = [t for t in takes if abs(len(t) / usual - 1) < 0.12] or takes
            best = max(ok, key=lambda t: pitch_range(t, sr))
            parts += [lengthen_pauses(best, sr, g), silence(0.7, sr)]
        x = widen_and_slow(np.concatenate(parts[:-1]), sr)
    sf.write(req["out"], x, sr)


main()
