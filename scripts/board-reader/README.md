# The board reader

Plyhouse reads chess positions from screenshots with a small neural network. These scripts make its weights, `src/shared/screenshot/weights.ts`. You only need them to train it again.

It learns only from boards that `boards.py` draws while it trains: real positions and random ones, in many piece sets, colors and sizes, with the marks, arrows, badges, blur and compression of a stream. Some squares are covered by something solid, and the network learns to report them as hidden. No screenshots of any site are used.

## What it learns from

- The chess piece sets that Plyhouse ships, listed in `THIRD_PARTY_NOTICES.md`.
- The chess figures of five openly licensed fonts: DejaVu Sans, Fairfax HD, Gothic A1, JuliaMono and Noto Sans Symbols 2.
- Positions from the [lichess.org open database](https://database.lichess.org/), CC0.

## Train it

You need Python 3.10 or newer, macOS or Windows (for the fonts of the coordinates), and preferably an Nvidia graphics card.

```sh
cd scripts/board-reader
python -m venv venv && . venv/bin/activate
pip install torch numpy opencv-python-headless pillow chess

# Piece sets as pictures, from Plyhouse and from the fonts you downloaded
npx playwright install chromium
node --import tsx render-pieces.ts work/pieces
python font_sets.py work/pieces fonts/*.ttf

# Positions from the first 36,000 games of a month
curl -s -r 0-29999999 https://database.lichess.org/standard/lichess_db_standard_rated_2026-09.pgn.zst | zstd -dc > work/games.pgn
python positions.py work/games.pgn work/positions.npy

python train.py work work/net.pt --minutes 85 --batch 128 --workers 15 --pool 20480
python export.py work/net.pt ../../src/shared/screenshot/weights.ts
npm test --prefix ../..
```

The shipped weights took 85 minutes with about these options, in four runs that each went on from the last with `--start`, on an Nvidia card with 16 GB and a processor with 24 threads. Drawing the boards is the slow part, so use as many workers as you have cores to spare. On a Mac, leave out all but `--minutes` and expect it to take several times as long. `python train.py --help` lists them all. With `--test <folder>` it also measures itself on piece sets that it never trains on. Keep some aside for that: nearly every network reads the sets it has seen.

`network.py` and `src/shared/screenshot/network.ts` describe the same network, so change them together.
