## What's new in 1.8

Checkers gets its own choice of pieces, players get ratings and flags, and many things you wait for take a fraction of the time.

- **Eight sets of checkers pieces.** **Customize → Pieces** has a switch for chess and checkers, and each game keeps its own set. Club, Boxwood, Stencil, Folded and Pixel match the chess sets of the same name. Tournament is red and ivory, and Regent is steel and marble for the two stone boards. Plain stays the default.
- **Ratings and flags.** An imported game shows each player's rating and flag beside the board if the file has them. You can set both while importing, or later by clicking the player. The review grades each player by that rating. Plyhouse remembers the country for the next game with the same name.
- **More queen sacrifices are brilliant.** A sacrifice now also counts when a second one would win too, or when the player wins everything back with checks. Sindarov's 33...Qe2+ against Gukesh in the 2026 World Championship is one of them.
- **Much less waiting.**
  - Below full strength, the computer answers a quarter of a second after your chess move instead of most of a second.
  - A pasted screenshot opens three to five times as fast.
  - While Plyhouse stays open, reviewing the same chess game again takes about a second at most, and a review after adding a move reuses what it already knows.
  - Home appears at once after the library was copied to another computer, and dialogs no longer freeze a study with thousands of moves.
  - Your own chess engines keep running while you step through a game in live analysis.
- **Chess levels in the right order.** Levels 600 to 1200 played better than level 1500. They are now clearly easier, and every level is stronger than the one below.
- **Updates go on by themselves.** When the connection breaks, Plyhouse stays in the app and tries again every minute, or at once with **Try again**. It normally loads only what changed. This works for updates that start from this version, on Windows and with the AppImage.
- **Clearer credits.** The credit for the Cburnett chess pieces only shows where you choose pieces, and no longer beside every board.
- **Fixed.** Games in which a side passes no longer empty the window. Boards are found in very tall and very wide screenshots. The last setting before quitting is always saved. An update no longer waits forever for a server that stopped answering.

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
