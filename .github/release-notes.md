## What's new in 1.6

Every player and every engine can have its own time now, nothing freezes anymore when you paste a screenshot, and updates are signed.

- **Your own times.** In a new game, **Custom** gives each player their own minutes and extra seconds, or no clock. A rematch swaps the clocks along with the colors.
- **Engine matches.** Each engine has a card with its own level and its own time: per move, or a clock for the whole game with extra seconds. Type in any time and up to 1,000 games. **Set up board** lets a match start from any position. Both engines play at full strength unless you choose otherwise.
- **Faster.** Pasting a screenshot used to freeze the window for about a third of a second. Now you don't notice it, and the position opens sooner. The first board after a start, large studies and engine settings react faster too. Unlimited analysis rests while the window is minimized.
- **Signed updates.** From this version on, Plyhouse only offers a new version that its owner signed.
- **Your own engines ask first.** An engine that has never run on this computer starts only after you say yes. After this update, Plyhouse asks once for each engine you have added.
- **Safer with files from others.** Very large or damaged PGN and PDN files no longer freeze the app, and one damaged study no longer keeps the rest of the library from opening. If saving fails, for example on a full disk, Plyhouse asks before you lose anything.
- **Newer Electron**, with the latest security fixes.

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
