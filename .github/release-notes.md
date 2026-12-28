## What's new in 1.6.1

Messages no longer push the page around, and errors say in plain words what went wrong and what to do.

- **A new version** shows as a small button beside the name on Home. It opens About Plyhouse, where you restart or download.
- **Pasted screenshots** open without a bar on top. Whose turn it is, which side is at the bottom and **Correct the pieces** are beside the board, where the moves will be.
- **Errors** are a small card above the page instead of a wide red bar. For example, a study that can't be saved says why and has a button to try again, and a pasted game with a mistake names the wrong move and where it is.
- **Dialogs** keep their size when something goes wrong in them.

Version 1.6 brought own times for every player and engine, faster screenshots and signed updates: [What's new in 1.6](https://github.com/AdminGodZ/Plyhouse/releases/tag/v1.6.0).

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
