<p align="center">
  <img src="resources/icon.png" width="96" height="96" alt="">
</p>

<h1 align="center">Plyhouse</h1>

<p align="center">
  <strong>Play and study chess and American checkers.</strong><br>
  Stockfish 19 and Regicide run locally on your desktop.
</p>

<p align="center">
  <a href="https://plyhouse.admingod.ch">Website</a> &nbsp;·&nbsp;
  <a href="#install">Install</a> &nbsp;·&nbsp;
  <a href="#at-the-board">Play</a> &nbsp;·&nbsp;
  <a href="#analysis-engines">Engines</a> &nbsp;·&nbsp;
  <a href="#game-review">Review</a> &nbsp;·&nbsp;
  <a href="#development">Build</a> &nbsp;·&nbsp;
  <a href="LICENSE">MIT</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/opera-game-dark.png">
  <img src="docs/screenshots/opera-game-light.png" width="100%" alt="Plyhouse reviewing the Opera Game. Morphy's knight has taken on b5, a brilliant move. Beside the board are both sides' accuracy, a graph of the game and how often each grade was given.">
</picture>

<p align="center">
  <em>The Opera Game, Paris, 1858. Morphy offers his knight with 10.Nxb5. Would you take it?</em>
</p>

<details>
<summary><strong>Play through the Opera Game</strong> · Copy the PGN</summary>

Paste this game anywhere on the Home screen. Select **10.Nxb5** in the move list. Black played **10…cxb5** and Morphy replied **11.Bxb5+**. Try **10…Qb4+** on the board to keep a second line alongside the game.

```text
[Event "Paris Opera"]
[Date "1858.??.??"]
[White "Paul Morphy"]
[Black "Duke Karl / Count Isouard"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6
7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 {If 10…cxb5, the bishop recaptures with check.}
10... cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6
15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0
```

</details>

## Install

Download Plyhouse from [plyhouse.admingod.ch](https://plyhouse.admingod.ch/#download) or [GitHub Releases](https://github.com/AdminGodZ/Plyhouse/releases/latest).

| Platform                         | File                                                         | First start                                                                                                                 |
| -------------------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| Windows 10 and 11                | `plyhouse-windows-x64.exe`                                   | Choose **More info**, then **Run anyway**.                                                                                  |
| macOS 13 or newer                | `plyhouse-macos-arm64.dmg` (Apple silicon) or `-x64` (Intel) | Drag it to Applications and open it. After the warning, choose **Open Anyway** in **System Settings → Privacy & Security**. |
| Ubuntu 22.04, Debian 12 or newer | `plyhouse-linux-amd64.deb`                                   | Nothing to do.                                                                                                              |
| Other Linux systems              | `plyhouse-linux-x86_64.AppImage`                             | Make the file executable.                                                                                                   |

The downloads aren't signed with a paid certificate, so Windows and macOS ask once whether you trust them. On Ubuntu, take the Debian package: Ubuntu 24.04 and newer keep the AppImage from using Chromium's sandbox.

Both engines are included. Once installed, Plyhouse works offline without an account.

### Updates

When you're online, Plyhouse asks GitHub for a newer version, shortly after it opens and twice a day. It sends nothing about you or your games.

Every new version is signed with a key that only the owner of Plyhouse has, and the app checks that before it offers one. Version 1.6 is the first that does.

- **Windows and the Linux AppImage** download it in the background, compare the file with the signature and install it when you quit. **About Plyhouse** shows how far the download is, and its **Restart now** does it right away. If the connection breaks, the download starts again by itself, up to three times, and **Try again** does it at once.
- **macOS and the Debian package** offer the download in **About Plyhouse**. macOS only lets apps with a paid certificate update themselves. After an update, allow the app once more as on the first start.

A button beside the name on Home tells you that a new version is there, and opens **About Plyhouse**. So does the info button at the top right, which shows your version and looks for a newer one right away. Your games and settings stay.

## At the board

- **Play** against an engine or a friend at the same computer, with or without a clock. Each player can have their own time. Engine hints stay hidden during play.
- **Analyze a game** by opening a file or pasting it on Home. Use PGN for chess, PDN for checkers or FEN for a position. You can also set up either board by hand.
- **Analyze a screenshot** of a chess or checkers board, for example from a live stream. Paste it anywhere in Plyhouse, and the position opens with the engine running. [More about screenshots](#screenshots)
- **Explore a variation** by playing a different move or clicking a move in an engine line. Plyhouse keeps the original line alongside yours.
- **Run an engine match** of up to 1000 games. Each engine has its own strength and its own time: up to 10 minutes per move, or a clock for the whole game with extra seconds for each move. The games start as usual or from the position on the board: set it up, or move the pieces there first.

Click the study title to rename it. **Home** saves the study to your library, including moves, notes, variations and reviews. Leaving a live game or match ends it after you confirm. Open the saved study to analyze the position.

Open **Customize** on Home or **Settings → Customize** at the board. In **Colors**, choose a preset or a custom color. The default board follows your choice. Pick a board in **Boards** to keep its colors independent.

In **Sounds**, preview moves and captures, adjust volume or choose which pieces you hear. **By game** uses soft wooden pieces for chess and discs for checkers. The speaker button mutes or restores sound without changing the volume. When you analyze, you hear the moves you play and the ones you step forward to.

<details>
<summary><strong>Keyboard shortcuts and board controls</strong></summary>

| Action                   | Shortcut                    |
| ------------------------ | --------------------------- |
| Analyze a game           | `Ctrl` + `O` or `⌘` + `O`   |
| Open a copied screenshot | `Ctrl` + `V` or `⌘` + `V`   |
| Start a study            | `Ctrl` + `N` or `⌘` + `N`   |
| Step back or forward     | `←` / `→`                   |
| Jump to the start or end | `↑` / `↓` or `Home` / `End` |
| Flip the board           | `F`                         |

Click a square with the right mouse button to mark it, or drag to draw an arrow. Marks are red and arrows are yellow. `Shift` swaps the two colors, `Alt` is green and `Shift` + `Alt` is blue. Draw the same again to remove it, or left-click an empty square to clear the board. Each position keeps its own drawings, in chess and in checkers. **Customize → Pieces** has several sets for each game and can hide the chess pieces for blindfold practice.

**Add your own** there takes a chess set from a folder with twelve pictures, one for each piece. Their names say what they show: `wk.png` is the white king and `bn.png` the black knight, and `white-king.svg` works as well. SVG, PNG, WebP, AVIF and JPEG all fit, best square and with a transparent background. Plyhouse keeps its own small copy in your library, so the folder can go. Your pieces never leave your computer.

</details>

<details>
<summary><strong>File formats, local storage and Chessium libraries</strong></summary>

Chess PGN and checkers PDN preserve variations, comments, numeric annotation glyphs, custom starting positions, colored arrows and marked squares. Export a game to share its moves, or back up the library to keep review reports and preferences as well.

Plyhouse saves each study in its own file under Electron's `userData/library` directory. It writes changes to a temporary file before replacing the original. If one study is damaged, the others can still load.

Plyhouse was called Chessium until November 2026. On first launch, it moves your old Chessium library and settings into the Plyhouse data folder if you don't already have a Plyhouse library.

</details>

### Screenshots

Take a screenshot of the whole screen or just the board, then press `Ctrl` + `V` or `⌘` + `V` in Plyhouse. You can also drop a picture on the window or choose it with **Analyze a game → Choose file**.

| System  | Copy a part of the screen                                  |
| ------- | ---------------------------------------------------------- |
| Windows | `Windows` + `Shift` + `S`                                  |
| macOS   | `Control` + `Shift` + `⌘` + `4`                            |
| Linux   | Your desktop's screenshot tool, with **Copy to clipboard** |

Plyhouse finds the board, sees whether it shows chess or checkers, reads the pieces and turns the board the way you saw it. The colored squares of the last move tell it whose turn it is. When a screenshot doesn't show that, Plyhouse makes a guess and says so beside the board, where you can change it with one click. It also names squares that were hard to read, for example because an emote or the streamer's camera covers them. **Correct the pieces** opens the position editor to fix them.

In checkers, the darker pieces are Black, who moves first. With only a few pieces left, a picture may not show which way the men move. Plyhouse then asks which side is at the bottom. It reads American checkers: Russian, Brazilian and pool checkers look the same on 8 × 8 squares, but Plyhouse analyzes them by American rules. Larger boards, such as 10 × 10, are not supported, and Plyhouse says so.

The board has to be flat and seen straight from above. A picture can't show whether a chess king or rook has moved before, so castling stays allowed while both stand on their first squares. The picture never leaves your computer.

## Analysis engines

| Game     | Live analysis                                                                                                     | Game review                                                  |
| -------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Chess    | **Stockfish 19** by default, Lite or a local UCI engine                                                           | Selected Stockfish profile or **Stockfish 19** as a fallback |
| Checkers | **[Regicide](https://github.com/AdminGodZ/Regicide)** by default or your own engine, both without an opening book | **Regicide**. The opening book only marks **Book** moves     |

In **Analyze**, the engine name and depth appear above the moves. Open **Analysis settings** next to the live analysis switch to change them.

- **Search depth** controls live analysis. Choose 1–30 or **Unlimited**. Unlimited analysis pauses while Plyhouse is minimized or hidden. Chess can display up to five lines.
- **Review depth** controls a full pass through the game. Both depths default to **14** and can be set independently.
- In an **engine match**, the selected analysis engine evaluates both sides at depth 14 for the evaluation bar.

The engines start with one processor core and little memory, so your computer stays quick. To let them loose, open **Engine settings** and turn on **Full strength**: every core, as much memory as the engine can use and no depth limit. You can also set each of these yourself:

- **Processor cores** makes the engine faster, up to all the cores you have.
- **Memory** holds the positions the engine has seen, which helps in long analysis. The bundled Stockfish takes up to 1 GB, other engines up to 4 GB or a quarter of your computer's memory.
- **Time per move** is how long the computer thinks when you play it at full strength. With a clock it takes less when time runs low.

They apply to live analysis and to games against the computer. A review with a bundled engine always uses the same settings, so it comes out the same.

### Your own engines

Open a board of the game, then **Engine settings → Add your own engine**. The engine then analyzes and plays like the others, and in **Match** you can pair any two.

- **Chess:** any program that speaks UCI.
- **Checkers:** an engine made for [CheckerBoard](https://www.fierz.ch/checkerboard.php), such as [KingsRow](https://edgilbert.org/EnglishCheckers/KingsRowEnglish.htm), Cake or GuiNN. Choose its library: a `.dll` file on Windows, a `.dylib` on a Mac, a `.so` on Linux. Another build of Regicide works too, as a program.

The engine must be made for your system. KingsRow and Cake come for Windows, so there you can pair them with Regicide. Choose the 64-bit file, usually the one with 64 in its name, and leave it in the folder it came in: it finds its book and databases there. CheckerBoard's engines always play at full strength, and Regicide keeps reviewing the games.

An engine is a program, so Plyhouse only starts those you added on this computer. If a library names another one, for example because you copied the library from elsewhere, Plyhouse asks once whether it may start.

<details>
<summary><strong>Custom engines, playing strength and endgame databases</strong></summary>

Stockfish 19 is the official program of the [Stockfish developers](https://stockfishchess.org), unchanged. Stockfish 19 Lite has a much smaller network and runs as JavaScript/WebAssembly from [Stockfish.js 19.0.1](THIRD_PARTY_NOTICES.md). Where the full Stockfish doesn't start, for example because an antivirus program blocks it, Lite takes its place and Plyhouse says so. Your own copy of Stockfish 19 shows up as **Your Stockfish 19**.

A native Stockfish 19 or newer can also review games if it passes inspection. Plyhouse checks the engine identity and its support for hash size, threads, at least three candidate lines (MultiPV) and win/draw/loss scores. For other custom engines, Plyhouse switches to the included Stockfish 19 for review. The review panel names the engine it will use.

As an opponent, **Full strength** removes the playing handicap. For Stockfish this disables the Elo limit and restores the maximum skill level. Its lowest Elo is 1320, and the levels from there on are its own. At a lower level it looks only one move ahead and overlooks some moves, more of them the lower the level is. Regicide approximates lower strengths by limiting depth and nodes. Its strength labels are estimates.

Regicide is a native checkers engine. To use an optional endgame database, select its folder in **Engine settings**, which you open from a checkers board. Regicide's `egdb_gen` builds these databases. KingsRow and GuiNN take their own databases the same way.

An engine for CheckerBoard is a library, not a program. Plyhouse runs each one in a small program of its own, [checkerboard-host](native/checkerboard-host.cpp), so a crash of the engine doesn't take Plyhouse down. The engine describes its search in its own words. Plyhouse reads the score, the depth and the line from that text.

</details>

## Game review

Choose **Review game** after playing or importing a game. Click the graph to jump to a move, or choose **Next key move** to step through the moments that decided the game. When another move **was better**, click it to try it. **Moves and engine** shows the move list and the live analysis.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/triple-jump-dark.png">
  <img src="docs/screenshots/triple-jump-light.png" width="100%" alt="Regicide traces White's forced triple jump from square 27 through 18 and 11 to the crown on square 2. The review marks the preceding capture as forced.">
</picture>

<p align="center">
  <em>Three jumps to the crown. After Black takes on 23, White must play 27×18×11×2.</em>
</p>

<details>
<summary><strong>Try the triple jump</strong> · Copy the PDN</summary>

Paste this game on Home and select Black's **9. 16x23**. In American checkers, Black moves first and captures are compulsory. Select the white piece on **27**, then square **2**. Plyhouse plays all three jumps and crowns the piece.

```text
[Event "Three jumps to the crown"]
[GameType "21"]
[Result "*"]

1. 11-15 23-19 2. 8-11 22-17 3. 9-14 25-22 4. 6-9 17-13
5. 14-17 21x14 6. 9x18x25 29x22 7. 2-6 22-17 8. 11-16 26-22
9. 16x23 {White has to jump three times, all the way to square 2.} 27x18x11x2 *
```

</details>

The engines evaluate positions. **Plyhouse assigns move labels and estimates each player's accuracy.** Forced moves don't count toward overall accuracy. Reports stay with the study until you change the main line. Choose **Review again** to refresh an older report. While it runs, Plyhouse remembers the moves of the last chess games it graded, some 50 games in at most 12 MB. So after a move is added, or when a game is reviewed again with the same settings, it only searches what is new.

<details>
<summary><strong>How chess moves are graded</strong></summary>

Stockfish searches at full strength and compares up to three candidate lines from the same position. If the played move is missing, Plyhouse searches that move separately at the depth the candidates reached. Scores are shown from White's perspective. The review uses each player's rating from the PGN or as you set it, and otherwise the one in the analysis settings. Stronger players are graded more strictly.

Up to six copies of the engine share the game, depending on your computer's processor and memory. The result is the same with one.

- A single verification pass can revisit an unstable result, a close grading decision or a tactical sequence. Plyhouse checks material recoveries and whether a sacrifice can be accepted. An exchange it cannot finish evaluating within budget stays unresolved.
- A provisional notice marks uncertain evidence. A separate check can run one more search for a reported mate. Its findings appear alongside the original grade without changing the score.
- In a lost game, winning chances hardly change anymore. So a move by the side that isn't ahead is at least a **Mistake** when it costs a pawn or lets the opponent mate by force. Chess.com's reviews usually do the same.
- **Brilliant** gives material away and is right. It still counts when the player wins everything back with checks, but not when they take the piece back one move later or when a move without a sacrifice wins as well.
- **Great** is the only good move. Taking back a piece doesn't count, as nobody has to find that.
- A forced move gets **Best** and full move accuracy. Opening recognition uses [Lichess opening and game data](THIRD_PARTY_NOTICES.md) to restore eligible **Book** labels after grading, leaving the search and accuracy unchanged.

Plyhouse uses its own model. Its labels and accuracy can differ from Chess.com's Game Review, whose full scoring rules are unpublished.

</details>

<details>
<summary><strong>How checkers moves are graded</strong></summary>

Regicide returns one line per search. Plyhouse searches each position of the game once, on its own. The position before a move supplies the best move and its score. The next position supplies the played move's score and doubles as the starting point for the next comparison. A finished game uses its actual result. Up to six copies of the engine share the game, and the result is the same with one.

Plyhouse converts scores in hundredths of a man to expected points with `1 / (1 + exp(-score / 110))`. The scale comes from Regicide's self-play. The chess review rating has no effect on checkers.

| Grade      | Expected points lost         |
| ---------- | ---------------------------- |
| Forced     | Only one legal move          |
| Best       | Regicide's choice or no loss |
| Excellent  | Below 0.02                   |
| Good       | 0.02 to below 0.05           |
| Inaccuracy | 0.05 to below 0.10           |
| Mistake    | 0.10 to below 0.20           |
| Blunder    | 0.20 or more                 |

Four more grades say what is special about a move:

- **Brilliant** gives a man away and is right. Either it wins more back, or the player goes on without it for a better game. Exchanges don't count, nor do men that were attacked anyway or games that any move wins.
- **Great** is the only good move, and not an obvious one. Every other move is at least 0.12 worse and leaves no better than an even game, and a two-move look does not show it.
- **Miss** passes up a man, a proven win or an opponent's mistake. A move that gives something away itself stays a **Blunder**.
- **Book** is a known opening move that holds up. The 156 three-move openings that are drawn from cards always count. After them, a move counts if Regicide's opening books know it and it stands the test: by the mean of several analyses it loses less than 0.075, a doubtful move also passes a much deeper search, and it doesn't lose when Regicide plays the game on for both sides. Book moves cost nothing.

In a lost game, winning chances hardly change anymore. So a move by the side that isn't ahead is at least a **Mistake** when it costs a man or lets the opponent win by force. When the loss was certain before the move, it is one if it gives a piece away and loses sooner. The review says how many pieces a bad move gives away.

Any other slower proven win or faster proven loss earns **Excellent** when the search establishes the distance. Database distances measure time to the next conversion, so Plyhouse leaves them out of this comparison. Checkers uses the same accuracy formulas as chess.

The scale has yet to be calibrated against human checkers games. The search after a move sees one ply farther into the game. Small opening evaluations can shift enough with depth to change a label.

</details>

## Development

Use **Node.js 24 or newer** and npm. For Regicide, install CMake 3.30 or newer, Ninja and a C++26 compiler with `#embed` support. The Linux CI build uses Clang 20.

```sh
npm ci --include=dev --strict-peer-deps
npm run build:regicide
npm run dev
```

The same command builds [checkerboard-host](native/checkerboard-host.cpp), which runs people's own checkers engines. For chess and local two-player checkers, skip it. `npm ci` also downloads the official Stockfish for your system and checks it against a [fixed checksum](scripts/fetch-stockfish.ts). Stockfish Lite is one of the npm dependencies. Plyhouse marks Regicide as unavailable until its executable is built.

<details>
<summary><strong>Development workflow and engine builds</strong></summary>

The renderer uses React, TypeScript, Tailwind CSS 4 and shadcn/ui. A typed, context-isolated Electron preload API handles access to engines, files and storage. [chess.js](https://github.com/jhlywa/chess.js) handles chess rules. The [checkers rules](src/shared/games/checkers) cover compulsory captures, branching jumps, crowning and game endings.

`npm run dev` updates the renderer through Vite, restarts Electron after main-process edits and reloads the window after preload changes. Restart the command after changing dependencies, environment variables or build configuration. Packaged apps in `dist/` keep their original build.

The [Regicide build script](scripts/build-regicide.ts) checks `REGICIDE_SRC` first, then a sibling `../Regicide` checkout, then a clone in `node_modules/.cache/regicide/src`.

| Variable                | Purpose                                                                                                                |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `REGICIDE_SRC`          | Build a specific local checkout as it stands.                                                                          |
| `REGICIDE_REF`          | Select a branch, tag or commit for the cached clone. The default follows the remote's default branch.                  |
| `REGICIDE_TARGET_FLAGS` | Override the portable CPU flags. The defaults include `-mcpu=apple-m1` on Apple Silicon and `-march=x86-64-v2` on x64. |
| `ENGINE_ARCH`           | Build for the other kind of Mac: `arm64` or `x64`. `npm run fetch:stockfish` reads it, too.                            |

The script places both executables and `build-info.json` in `resources/engines/regicide/<platform>-<arch>/`, then checks that Regicide returns a move and that the host runs a [small test engine](native/test-engine.cpp).

</details>

<details>
<summary><strong>Checks</strong></summary>

Run the build before the tests. Some tests read compiled files from `out/`.

```sh
npm run build
npm run lint
npx prettier --check .
npm test
```

[CI](.github/workflows/ci.yml) builds Regicide and runs these checks on pull requests and pushes to `master`. Local Regicide tests need a built executable. The optional native Stockfish test reads `PLYHOUSE_NATIVE_STOCKFISH_PATH`.

After building, run `npm run test:player` on a desktop to exercise the controls, local play, imports and saved preferences in a temporary library.

Plyhouse must not get slower. [CI](.github/workflows/ci.yml) builds each pull request and the commit in [performance-reference.txt](scripts/performance-reference.txt), then [measures both](scripts/performance.ts) in turns on the same machine: start, screenshots, large studies, live analysis, reviews, memory and size. It fails if anything got worse. The reference stays the same from one change to the next, so many small losses can't add up. Move it forward only when Plyhouse got faster or the check learned to measure something new. To compare with another built checkout yourself:

```sh
npm run test:performance -- ../reference
```

Type checking uses TypeScript 7 through the `typescript-compiler` alias. Keep the explicit compiler commands in [package.json](package.json). The `typescript` package stays at 6.0.3 for the compiler API used by typescript-eslint. ESLint 10 uses `@eslint-react/eslint-plugin`.

</details>

### Packaging

Build on the target platform. Each command builds the app and Regicide, then writes the output to `dist/`.

```sh
npm run build:unpack   # Test locally
npm run build:win      # Installer
npm run build:linux    # AppImage and .deb
npm run build:mac      # .dmg
```

The [package configuration](electron-builder.yml) includes Plyhouse's MIT license, both Stockfish engines and their GPL license, the platform's Regicide binary and its MIT license, and third-party notices. Your own engines stay on your computer.

<details>
<summary><strong>Releasing</strong></summary>

The [Release workflow](.github/workflows/release.yml) builds the Windows, Linux and macOS downloads, installs each one on a clean machine and [uses the app](scripts/test-package.ts): a game and a review with both engines, then a restart. Run it by hand to test the packages without a release. Pull requests that change the packaging run it too.

To release, merge the new version in [package.json](package.json) and [package-lock.json](package-lock.json). Then push a matching tag from that commit. This example assumes version `1.0.0`.

```sh
git tag v1.0.0
git push origin v1.0.0
```

When every test passes, the workflow drafts the GitHub release. Nobody else sees it yet. Sign it on the owner's Mac, from the same commit:

```sh
npm run sign-release
```

It checks that GitHub built the files from this commit, asks for a fingerprint, adds the signature and makes the release public. After that, nobody can change its files, and the website's download buttons lead to them. The key never leaves the Mac's security chip. If the Mac is gone, `npm run sign-release -- --reserve` takes the reserve key, a text in the owner's password manager. The public halves of both keys are in [resources/update.json](resources/update.json). The [release notes](.github/release-notes.md) start with the same text each time, followed by the merged pull requests.

The macOS app carries a local signature only. Opening it without a warning takes a paid Apple developer certificate and notarization, and Windows needs a certificate of its own.

</details>

### Website

The home and download page is in [`site/`](site), built with [Astro](https://astro.build) as a static site. Vercel publishes `master` at [plyhouse.admingod.ch](https://plyhouse.admingod.ch). It has its own dependencies and reads the piece sets, board colors, icon, version and screenshots from the app.

```sh
cd site
npm ci
npm run dev        # http://localhost:4321
npm run check      # Astro and TypeScript diagnostics
npm run build      # static files in site/dist
npm run test:e2e   # browser tests of the built site; needs: npx playwright install chromium
```

Its grades and scores come from Plyhouse's own review. Refresh them from the repository's root after the review model or the bundled Stockfish changes; it takes under a minute.

```sh
node --import tsx scripts/build-site-data.ts
```

### Comparing reviews

To measure a change to the chess review, compare its grades with a reference you supply. The reference is a JSON list of games. Each game needs a `name`, `pgn`, `source`, `capturedAt`, `depth` and `rating`, and can add `classifications` (one per move), `whiteAccuracy` and `blackAccuracy`.

```sh
npm run review:benchmark -- reference.json report.json
```

Add `--depth N` to change the depth, `--native-engine /absolute/stockfish` to use a local Stockfish instead of the bundled one, or `--replay snapshot.json` to grade saved evaluations again without a new search.

## License and credits

Plyhouse and its [Knight logo](resources/icon.svg) are distributed under the [MIT License](LICENSE). In the app, open **Help → Plyhouse license (MIT)** to read the full text.

The bundled engines, Cburnett chess pieces, fonts and opening data retain their own licenses. See **Help → Third-party notices** or the [notices in this repository](THIRD_PARTY_NOTICES.md) for credits and source information.

The flags are in the public domain. They come from [Wikimedia Commons](https://commons.wikimedia.org) by way of [country-flags](https://github.com/hampusborgos/country-flags), and [draw-flags.ts](scripts/draw-flags.ts) puts them together.

The other chess pieces, the checkers pieces and the boards are Plyhouse's own, drawn in code: [draw-pieces.ts](scripts/draw-pieces.ts) and [draw-boards.ts](scripts/draw-boards.ts). The Doomsday and God Emperor boards and the Regent checkers pieces are pictures, made for Plyhouse with an image generator.
