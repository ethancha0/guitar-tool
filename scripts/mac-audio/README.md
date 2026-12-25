# Audio tools for the Mac

Two jobs Fretly leaves to your own computer. Each runs once per song and writes a file next to
the song, which you load on the song's Cuts page. No file is uploaded, by the scripts or by Fretly.

| Script | Makes | With |
| --- | --- | --- |
| `no-bass.sh` | `Song (no bass).wav` | [Demucs](https://github.com/adefossez/demucs) 4.1.0, MIT |
| `find-sections.sh` | `Song.sections.json` | [all-in-one-mlx](https://github.com/ssmall256/all-in-one-mlx) 1.0.14, MIT |

You need Python 3.10 to 3.13 (`brew install python@3.12`). `find-sections.sh` also needs Apple
silicon and macOS 14 or newer.

1. On the song's Cuts page, open **Files** and choose **Save the recording**. Use that file: its
   times match the app's exactly.
2. In the project folder, run:

   ```bash
   scripts/mac-audio/no-bass.sh ~/Downloads/"Song.wav"
   ```

   ```bash
   scripts/mac-audio/find-sections.sh ~/Downloads/"Song.wav"
   ```

3. Load the new file under **Files**.

The first run installs the tool into `scripts/mac-audio/.venv-…` and downloads its model, so it takes
longer. To remove everything, delete those folders, and `demucs` and `all-in-one-mlx` files under
`~/.cache`.

Neither has been run on a Mac yet: the flags are checked against each tool's source, and the
scripts against stand-ins for the tools (`scripts.test.sh`).
