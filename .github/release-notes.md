## What's new in 1.8

Checkers gets its own choice of pieces, and a broken connection no longer ends an update.

- **Eight sets of checkers pieces.** **Customize → Pieces** has a switch for chess and checkers, and each game keeps its own set. Club, Boxwood, Stencil, Folded and Pixel match the chess sets of the same name. Tournament is red and ivory, and Regent is steel and marble for the two stone boards. Plain stays the default.
- **Updates go on by themselves.** When the connection breaks, Plyhouse stays in the app and tries again every minute, or at once with **Try again**. It normally loads only what changed. This works for updates that start from this version, on Windows and with the AppImage.
- **Clearer credits.** The credit for the Cburnett chess pieces only shows where you choose pieces, and no longer beside every board.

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
