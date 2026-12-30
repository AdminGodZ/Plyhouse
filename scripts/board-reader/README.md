# The board reader

Plyhouse reads positions from screenshots with two small neural networks, one for chess and one for checkers. These scripts make their weights, `src/shared/screenshot/weights.ts` and `checkers-weights.ts`. You only need them to train a network again.

They learn only from boards that `boards.py` and `checkers.py` draw while they train: real positions and random ones, in many piece sets, colors and sizes, with the marks, arrows, badges, blur and compression of a stream. Some squares are covered by something solid, and the networks learn to report them as hidden. The checkers network also reports faded pieces and one in somebody's hand. No screenshots of any site are used.

The checkers network also tells whether a board shows checkers or chess, so every fifth board it sees shows chess.

## What it learns from

- Eleven chess piece sets that Plyhouse once shipped, listed in `THIRD_PARTY_NOTICES.md`. They are still in this repository's history.
- The chess figures of five openly licensed fonts: DejaVu Sans, Fairfax HD, Gothic A1, JuliaMono and Noto Sans Symbols 2.
- Positions from the [lichess.org open database](https://database.lichess.org/), CC0.
- Checkers pieces that `checkers.py` makes up, new ones for every board: discs with rings, grain, shine and edges. Kings carry crowns, stars, letters or the outline of a chess king or queen, or are a stack of two or three discs.
- Checkers positions from games that Regicide plays against itself.

## Train it

You need Python 3.10 or newer, macOS or Windows (for the fonts of the coordinates), and preferably an Nvidia graphics card.

```sh
cd scripts/board-reader
python -m venv venv && . venv/bin/activate
pip install torch numpy opencv-python-headless pillow chess

# Piece sets as pictures, from Plyhouse and from the fonts you downloaded
npx playwright install chromium
mkdir -p work/sets && git -C ../.. archive c7959c7 src/renderer/src/assets/pieces | tar -x --strip-components 5 -C work/sets
node --import tsx render-pieces.ts work/pieces work/sets
python font_sets.py work/pieces fonts/*.ttf

# Positions from the first 36,000 games of a month
curl -s -r 0-29999999 https://database.lichess.org/standard/lichess_db_standard_rated_2026-09.pgn.zst | zstd -dc > work/games.pgn
python positions.py work/games.pgn work/positions.npy

# Checkers positions from 20,000 games. `npm run build:regicide` puts the engine under resources/engines.
node --import tsx checkers-positions.ts ../../resources/engines/regicide/*/regicide 20000 work/checkers-positions.npy

python train.py chess work work/net.pt --minutes 85 --batch 128 --workers 15 --pool 20480
python export.py chess work/net.pt ../../src/shared/screenshot/weights.ts
python train.py checkers work work/checkers.pt --minutes 120 --batch 128 --workers 15 --pool 20480
python export.py checkers work/checkers.pt ../../src/shared/screenshot/checkers-weights.ts
npm test --prefix ../..
```

The shipped weights took 85 minutes for chess and 120 for checkers with about these options, each in several runs that went on from the last with `--start`, on an Nvidia card with 16 GB and a processor with 24 threads. Drawing the boards is the slow part, so use as many workers as you have cores to spare. On a Mac, leave out all but `--minutes` and expect it to take several times as long. `python train.py --help` lists them all. With `--test <folder>` it also measures itself on piece sets that it never trains on: a folder for each set, with pictures such as `wk.png` for chess, and `bm`, `bk`, `wm` and `wk` (black man, black king and so on) for checkers. Keep some aside for that: nearly every network reads the sets it has seen.

## The fast loops

Nearly all the time goes into a few loops: scaling the picture, searching it for a board and running the networks. `kernels.rs` has them for WebAssembly with SIMD, and `src/shared/screenshot/simd.ts` calls them. On a computer without either, the reader uses the same loops in JavaScript, which take several times as long.

The compiled module is in the repository, as text in `src/shared/screenshot/kernels.ts`, so nobody needs Rust to build Plyhouse. After a change to `kernels.rs`, install [Rust](https://rustup.rs) and compile it again:

```sh
rustup toolchain install 1.100.0 --profile minimal --target wasm32-unknown-unknown
node --import tsx build-kernels.ts
npm test --prefix ../..
```

The tests fail when the module comes from another version of `kernels.rs`, and when its loops don't come to the same results as those in JavaScript. `node --import tsx build-kernels.ts --check` compiles it once more and compares every byte.

## Change it

`network.py` and `src/shared/screenshot/network.ts` describe the same networks, so change them together. `kernels.rs` works for any number of channels that is a multiple of four. The `PLACES` in `position.ts` and `checkers-position.ts`, which tell which side is at the bottom, come from `positions.py` and `checkers_places.py`.
