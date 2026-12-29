# Third-party notices

Plyhouse's own MIT license is in `LICENSE.txt` in the packaged app's resources directory. The paths below are relative to that directory.

## Engines

[Regicide](https://github.com/AdminGodZ/Regicide) powers American checkers. Copyright (c) 2026 AdminGod. Its [MIT license](https://github.com/AdminGodZ/Regicide/blob/master/LICENSE) ships alongside the executable as `engine/regicide/LICENSE.txt`. The file `engine/regicide/build-info.json` identifies the source used for the build.

[Stockfish 19](https://stockfishchess.org) powers chess. Copyright (c) 2004-2026 the Stockfish developers. Plyhouse bundles their official, unmodified executable under GNU GPL version 3. Its source, build instructions and network are part of the [Stockfish 19 release](https://github.com/official-stockfish/Stockfish/releases/tag/sf_19), and the [source of that release](https://github.com/official-stockfish/Stockfish/tree/sf_19) is also available on its own.

Stockfish 19 Lite is the unmodified Lite engine of Stockfish.js 19.0.1, maintained by Nathan Rugg and the Stockfish contributors, also under GNU GPL version 3. Each engine runs as a separate UCI process. The license of both is included at `engine/stockfish/Copying.txt`.

Corresponding source and build instructions for the Lite engine are available at [Stockfish.js 19.0.1](https://github.com/nmrugg/stockfish.js/tree/0d5dd7944f88c817c07a26bc4fb1905d5f9c46d6), the verified commit behind tag `v19.0.1`. The [npm stockfish 19.0.1 distribution](https://www.npmjs.com/package/stockfish/v/19.0.1) contains the binaries.

## Libraries and artwork

Chess rules use [chess.js](https://github.com/jhlywa/chess.js), BSD-2-Clause. Updates use [electron-updater](https://github.com/electron-userland/electron-builder/tree/master/packages/electron-updater), MIT. Interface components use [shadcn/ui](https://github.com/shadcn-ui/ui) and Radix UI, MIT, with Lucide icons, ISC. The bundled Geist font uses the SIL Open Font License. The license texts of the bundled libraries, the font and the chess pieces are in `LICENSES.txt`.

The chess piece sets are unmodified SVG files, taken from the [lichess-org/lila](https://github.com/lichess-org/lila/tree/master/public/piece) repository, whose `COPYING.md` records each set's licence. Only the file names were changed, to lower case:

- Cburnett by [Colin M. L. Burnett](https://en.wikipedia.org/wiki/User:Cburnett), used under the 3-clause BSD licence, one of the licences he offers on [Wikimedia Commons](https://commons.wikimedia.org/wiki/Category:SVG_chess_pieces) (the others are GPL, GFDL and CC BY-SA 3.0).
- Chessnut by [Alexis Luengas](https://github.com/LexLuengas/chessnut-pieces), Apache 2.0.
- Fantasy, Spatial and Celtic by [Maurizio Monge](https://github.com/maurimo/chess-art), MIT.
- Firi by [James Faure](https://github.com/jfaure/Firi-pieceset), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- Papercut by [Nikolay Anzarov](https://nikoichu.itch.io/), CC BY 4.0.
- Totoy by Kosal Sen, CC BY 4.0.
- Kiwen-suwi by [neverRare](https://github.com/neverRare), CC BY 4.0.
- RhosGFX by [RhosGFX](https://rhosgfx.itch.io/), [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
- Shapes by [flugsio](https://github.com/flugsio/chess_shapes), [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

The sounds of the wooden pieces come from [Chess Pieces Move (Far)](https://freesound.org/s/733932/) by JJTaynos, [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). `scripts/board-sounds/make.py` cuts and softens them.

The boards, the checkers pieces and the move-quality icons are drawn in Plyhouse's own code. The Book icon is Lucide's `book-open`, ISC, and the punctuation marks are outlines from Geist.

## Screenshot reader

The networks that read chess and checkers positions from screenshots were trained for Plyhouse, on boards drawn by the scripts in `scripts/board-reader`. For chess they use the chess piece sets listed above, the chess figures of the fonts [DejaVu Sans](https://dejavu-fonts.github.io/) (Bitstream Vera license), [Fairfax HD](https://github.com/kreativekorp/open-relay), [Gothic A1](https://fonts.google.com/specimen/Gothic+A1), [JuliaMono](https://github.com/cormullion/juliamono) and [Noto Sans Symbols 2](https://fonts.google.com/noto/specimen/Noto+Sans+Symbols+2) (all SIL Open Font License 1.1), and positions from the first 36,000 games of `lichess_db_standard_rated_2026-09.pgn.zst` in the [lichess.org open database](https://database.lichess.org/), CC0 1.0 Universal. For checkers the scripts draw the pieces themselves; some kings show the outline of a king or queen from the chess piece sets listed above. The checkers positions come from games that Regicide played against itself. Plyhouse ships only the resulting weights, not the fonts or the games.

## Opening data

Opening positions are derived from [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings/tree/a6189a30dc273ccb21fc2536a9a2fefd5592a67a), CC0 1.0 Universal, containing 3,865 named lines and 7,982 unique positions. A further 4,060 positions come from the [lichess.org open database](https://database.lichess.org/), CC0 1.0 Universal: the first 3,000,000,000 bytes of each of `lichess_db_standard_rated_2026-06.pgn.zst` through `2026-09`, which contain 623,337 rated blitz, rapid and classical games between players rated 2200+. Positions within 40 plies that occur in at least 1 of 5,000 of those games are kept. To rebuild, run `for m in 06 07 08 09; do curl -s -r 0-2999999999 https://database.lichess.org/standard/lichess_db_standard_rated_2026-$m.pgn.zst | zstd -dc 2>/dev/null; done | npx tsx scripts/build-opening-book.ts <chess-openings checkout> - "<source description>"`, then Prettier. The CC0 text is included in `resources/openings/CC0.txt`. This is opening data only; Plyhouse's analysis and interface are independently implemented.

The opening moves of checkers come from the opening books of [Regicide](https://github.com/AdminGodZ/Regicide) (MIT) and its own analysis. `scripts/build-checkers-book.ts` judges them and says how to rebuild the list.
