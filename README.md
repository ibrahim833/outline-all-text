# Outline All Text

A free Adobe Illustrator panel that turns every text in a document into outlines in one click,
and keeps your original file with its live text.

**Select All + Type > Create Outlines** misses text on locked or hidden layers, in locked or hidden
objects, and inside symbols. This panel reaches all of them, then puts every lock and hidden state
back the way it was.

<img src="docs/panel.png" width="330" alt="The Outline All Text panel in Illustrator">

[বাংলায় পড়ুন](README.bn.md)

## What it does

- **Counts first.** Shows how many texts the file has: point, area, on a path, empty, locked,
  hidden, overset, plus symbols and the fonts used. Missing fonts show in red.
- **Outlines** the whole document, the selection, or every open file. Text inside symbols and
  envelopes is included; those symbols are broken apart and those envelopes expanded.
- **Keeps your original.** By default it saves `<name>_outlined.ai` (and a print PDF if you want)
  and leaves your own file with live text. It asks before replacing an existing copy.
- **Checks the result.** Lists any font still in the saved copy, and warns about substitute fonts,
  overset text, graphs, linked files and missing links.

## Requirements

Illustrator 2021 (25.0) or later, macOS or Windows. Tested on Illustrator 2026 on macOS.
**Not yet tested on Windows or on Illustrator 2021 itself:** reports are welcome.

## Install

Download the installer from [Releases](https://github.com/ibrahim833/outline-all-text/releases/latest).
Quit Illustrator first.

- **macOS:** unzip `OutlineAllText-macOS.zip` and open the `.pkg`. If macOS blocks it, click Done, then
  System Settings > Privacy & Security > **Open Anyway**.
- **Windows:** unzip all of `OutlineAllText-Windows.zip`, then double-click `Install.cmd`. If Windows
  warns you, click More info > Run anyway.

Start Illustrator and open **Window > Extensions > Outline All Text**.

The extension is signed with the author's own certificate. The installers aren't registered with
Apple or Microsoft, which is why the system warns you.

## Install from source

**macOS**

```bash
sh tools/install-dev.sh
```

Restart Illustrator and open **Window > Extensions > Outline All Text**. The script links this
folder, so keep it where it is. To remove the panel: `sh tools/install-dev.sh --remove`.

**Windows**

1. Copy `CSXS`, `client` and `host` into `%APPDATA%\Adobe\CEP\extensions\outline-all-text\`.
2. The source is unsigned, so turn on CEP debug mode in Command Prompt:
   `for %v in (9 10 11 12 13) do reg add HKCU\Software\Adobe\CSXS.%v /v PlayerDebugMode /t REG_SZ /d 1 /f`
3. Restart Illustrator.

Debug mode lets Illustrator load any unsigned extension, not only this one. `install-dev.sh` turns
it on too, and `--remove` leaves it on.

## Known limits

- Text in graphs, blends and opacity masks is not outlined. The font check tells you when some is left.
- Overset text: only the part that shows becomes outlines.
- «Change this file» changes the open document and saves nothing; File > Revert brings back the
  last saved version.

## Code

| Path | What |
|---|---|
| `host/index.jsx` | ExtendScript: `OutlineText.scan()` and `OutlineText.run()`. ES3, ASCII only |
| `client/` | The panel: HTML, CSS and plain JavaScript, no dependencies |
| `CSXS/manifest.xml` | The CEP manifest |
| `tools/package.mjs` | Builds the macOS and Windows installers in `dist/` (macOS, Node 18+) |

Open `client/index.html` in a browser to see the layout with sample data. How the code works, and
how to test it safely, is in [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Copyright (C) 2026 Ibrahim Hossain. [GPL-3.0-or-later](LICENSE): use, study, change and share it;
if you distribute a changed version, share its source under the same license. No warranty.

Adobe and Illustrator are trademarks of Adobe Inc. This project is not made or endorsed by Adobe.

Made by [Creative Ibrahim](https://creativeibrahim.com).
