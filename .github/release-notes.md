## What's new in 1.5

Checkers now has nearly everything chess has, and the engines can use your whole computer.

- **Checkers screenshots.** Paste a picture of a checkers board, for example from a live stream, and its position opens with the engine running. Plyhouse sees by itself whether it is chess or checkers, and names squares that were hard to read. The board has to be 8 × 8 and seen from straight above.
- **Your own checkers engines.** Add an engine made for CheckerBoard, such as KingsRow, Cake or GuiNN, or another build of Regicide. It analyzes and plays, and in **Match** you can pair any two. KingsRow and Cake only exist for Windows.
- **Checkers reviews** have the same grades as chess now, with **Brilliant**, **Great**, **Miss** and **Book**. The board shows the grade on the piece that moved.
- **Fairer grades in lost games.** A move that gives material away there is a **Mistake** now, no longer **Excellent**, in chess and checkers. Checkers reviews also say how many pieces it gave away. Choose **Review again** to regrade an older game.
- **Full strength.** In the engine settings, let an engine use every processor core and far more memory, and choose how long it thinks about each move. The usual settings stay easy on your computer.
- **Evaluation bar.** It moves calmly instead of jumping with every new depth. When the engine has found a mate, the bar keeps it from move to move.
- **Drawing.** Right-click a square to mark it, or drag with the right button to draw an arrow, on both boards. PGN and PDN files keep your drawings.
- **Sounds.** Chess pieces sound like soft wood now.

Popups fade out when you close them, Home stays in place when you switch games, and the grade icons sit exactly in the middle of their circles.

Version 1.0 can't update itself, so please download this version once by hand. Your games and settings stay.

## Downloads

| System                            | File                             |
| --------------------------------- | -------------------------------- |
| Windows 10 and 11                 | `plyhouse-windows-x64.exe`       |
| macOS 13 or newer, Apple silicon  | `plyhouse-macos-arm64.dmg`       |
| macOS 13 or newer, Intel          | `plyhouse-macos-x64.dmg`         |
| Ubuntu 22.04, Debian 12 and newer | `plyhouse-linux-amd64.deb`       |
| Other Linux systems               | `plyhouse-linux-x86_64.AppImage` |

GitHub builds these files from this repository and notes that down. To check a download, use GitHub's command line tool: `gh attestation verify <file> --repo AdminGodZ/Plyhouse`.

## The first start

The downloads aren't signed with a paid certificate, so your system asks once whether you trust them.

- **Windows:** choose **More info**, then **Run anyway**.
- **macOS:** drag Plyhouse to Applications and open it. After the warning, go to **System Settings → Privacy & Security** and choose **Open Anyway**.
- **Linux:** the Debian package needs nothing else. Make the AppImage executable, then open it.
