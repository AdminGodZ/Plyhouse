## What's new in 1.7

Boards and chess sets made for Plyhouse, your own pieces from a folder, and reviews in about half the time.

- **Nine new boards**, from plywood and smoked oak to linen, midnight and polished stone. **Match app** stays the default. If you used one of the old boards, you get the new one that comes closest.
- **Five new chess sets**: Club, Boxwood, Stencil, Folded and Pixel. They replace the sets by other people. Cburnett stays the default.
- **Your own pieces.** **Customize → Pieces → Add your own** takes a folder with twelve pictures, named like `wk.png` or `white-king.svg`. They stay on your computer.
- **Reviews about twice as fast.** Plyhouse now runs the desktop version of Stockfish 19. It finds the same moves and gives the same grades, and needs less memory.
- **Three engine arrows.** The first three lines have an arrow each. The thicker the arrow, the better the move.
- **Fairer grades.** Taking a piece back is no longer called Great just because nothing else was good. In checkers, Book is only for opening moves that hold up. Choose **Review again** for games you have already reviewed.
- **Calmer drawing.** Marks and arrows appear when you let go of the mouse button and fade when you take them away.

This update downloads about 80 MB, because the engine is new. Later ones are small again.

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
