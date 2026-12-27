"""Cuts the wooden landings out of a recording of real chess pieces and makes them soft.

    python scripts/board-sounds/make.py <recording>

The recording is "Chess Pieces Move (Far)" by JJTaynos, https://freesound.org/s/733932/ (CC0 1.0).
Needs numpy, scipy and soundfile. Writes src/renderer/src/assets/sounds/wood-*.wav.
"""

import sys
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import butter, lfilter, resample_poly, sosfilt, sosfiltfilt

RATE = 48000
OUT = Path(__file__).parents[2] / 'src/renderer/src/assets/sounds'

# Where in the recording, in seconds, a piece is set down gently, and where a bit more firmly.
MOVES = (55.09, 49.76, 60.14, 36.51, 11.90, 47.41)
CAPTURES = (14.36, 19.50, 30.51)

# The tone every take is brought close to: the level of each octave, in dB.
OCTAVES = np.array([125, 250, 500, 1000, 2000, 4000, 8000])
TONE = np.array([-22, -8, -3.5, -5, -15, -26, -38])
FIRM = np.array([4, 3, 0, 0, 1, 1, 0])


def ms(n: float) -> int:
    return round(n * RATE / 1000)


def gain(db):
    return 10 ** (np.asarray(db) / 20)


def cut(recording: np.ndarray, second: float) -> np.ndarray:
    """One landing: 200 ms from just before the contact."""
    x = recording[int(second * RATE) - ms(60) :][: ms(360)]
    x = sosfiltfilt(butter(2, 75, 'hp', fs=RATE, output='sos'), x)
    peak = np.abs(x[ms(50) : ms(120)]).max()
    contact = ms(50) + int(np.argmax(np.abs(x[ms(50) :]) > 0.06 * peak))
    x = x[contact - ms(1) :][: ms(200)] / peak
    x[: ms(0.7)] *= np.sin(np.linspace(0, np.pi / 2, ms(0.7))) ** 2
    x[ms(90) :] *= np.cos(np.linspace(0, np.pi / 2, len(x) - ms(90))) ** 3
    return x


def tone(x: np.ndarray) -> np.ndarray:
    power = np.abs(np.fft.rfft(x[: ms(80)], 1 << 14)) ** 2
    f = np.fft.rfftfreq(1 << 14, 1 / RATE)
    e = np.array([power[(f >= o / 2**0.5) & (f < o * 2**0.5)].sum() for o in OCTAVES])
    return 10 * np.log10(e / e.sum() + 1e-9)


def equalize(x: np.ndarray, db: np.ndarray) -> np.ndarray:
    """Changes the octaves with a minimum phase filter: nothing sounds before the contact."""
    n = 4096
    f = np.maximum(np.fft.rfftfreq(n, 1 / RATE), 20)
    log = np.log(gain(np.interp(np.log2(f), np.log2(OCTAVES), db)))
    cepstrum = np.fft.ifft(np.concatenate([log, log[-2:0:-1]])).real
    cepstrum[1 : n // 2] *= 2
    cepstrum[n // 2 + 1 :] = 0
    return np.convolve(x, np.fft.ifft(np.exp(np.fft.fft(cepstrum))).real[:1024])[: len(x)]


def soften(x: np.ndarray, target: np.ndarray, edge: float, fade: float) -> np.ndarray:
    """Rounds off the first click, takes away the highs above `edge` Hz and lets the rest die
    away within `fade` ms."""
    for _ in range(2):
        x = equalize(x, np.clip(0.8 * (target - tone(x)), -14, 14))
    x = sosfilt(butter(2, edge, 'lp', fs=RATE, output='sos'), x)
    x = np.tanh(2.2 * x / np.abs(x).max())
    x = sosfilt(butter(2, 1.4 * edge, 'lp', fs=RATE, output='sos'), x)
    x[: ms(1.6)] *= np.sin(np.linspace(0, np.pi / 2, ms(1.6))) ** 2
    x *= np.exp(-np.maximum(np.arange(len(x)) / RATE * 1000 - 8, 0) / fade)
    x[-ms(40) :] *= np.cos(np.linspace(0, np.pi / 2, ms(40))) ** 2
    return x


def loudness(x: np.ndarray) -> float:
    """The loudest 100 ms, weighted like an ear (ITU-R BS.1770)."""
    y = np.pad(x, (0, ms(100)))
    y = lfilter([1.53512486, -2.69169619, 1.19839281], [1, -1.69065929, 0.73248077], y)
    y = lfilter([1, -2, 1], [1, -1.99004745, 0.99007225], y)
    energy = np.cumsum(np.pad(y**2, (1, 0)))
    return 10 * np.log10((energy[ms(100) :] - energy[: -ms(100)]).max() / ms(100)) - 0.69


def main() -> None:
    recording, rate = sf.read(sys.argv[1], always_2d=True)
    recording = resample_poly(recording.mean(1), RATE, rate)
    takes = [(f'wood-{i + 1}', t, TONE, 2600, 32, -28) for i, t in enumerate(MOVES)]
    takes += [
        (f'wood-capture-{i + 1}', t, TONE + FIRM, 2860, 43.2, -26) for i, t in enumerate(CAPTURES)
    ]
    for name, second, target, edge, fade, level in takes:
        x = soften(cut(recording, second), target, edge, fade)
        x = resample_poly(x * gain(level - loudness(x)), 147, 160)[: 44100 * 160 // 1000]
        x[-441:] *= np.linspace(1, 0, 441)
        x[0] = 0
        sf.write(OUT / f'{name}.wav', x, 44100, subtype='PCM_16')


main()
