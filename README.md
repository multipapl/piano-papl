# Piano Papl

A local web app for learning live piano versions of songs. It plays the original recording, shows the chords and the keys of both hands in time, loops hard passages, and can mute the piano so you play it yourself. For guitar it has a plain mixer that mutes one guitar of a song.

This repository contains the engine only. It has no lessons, no recordings and no model weights. The user adds their own songs, and the models are downloaded in the setup below.

This README is written for a coding agent that sets the project up and uses it for the user.

## Dependencies

Platform: Windows 10 or 11 with an NVIDIA GPU. The player alone needs only Node.js. The GPU, FFmpeg and Python parts are needed to separate audio and find notes. Paths and scripts are Windows-specific.

### Programs

| Program | Version | Used for | Install |
|---|---|---|---|
| Node.js | 24 or newer, tested with 24.18 | server and player, no npm packages | `winget install --id OpenJS.NodeJS.LTS -e` |
| FFmpeg with ffprobe | tested with 8.1 | audio decoding and muxing, both must be in PATH | `winget install --id Gyan.FFmpeg -e` |
| uv | tested with 0.11 | Python environment | `winget install --id astral-sh.uv -e` |
| NVIDIA driver | with CUDA 12.8 support, tested with 621.47 | running the models | check with `nvidia-smi` |

Python 3.12 is installed by uv. Python packages, including PyTorch for CUDA 12.8, are pinned in `piano-remover/requirements.txt`. Both Python tools share one environment, `piano-remover/.venv`.

### Models

| File to create | Model | Source | Size | SHA-256 |
|---|---|---|---|---|
| `piano-remover/models/BS-Roformer-SW.ckpt` | BS-Roformer SW, separates voice, piano and other instruments | [download](https://github.com/nomadkaraoke/python-audio-separator/releases/download/model-configs/BS-Roformer-SW.ckpt) | 699 MB | `24e7d35ee9c64415673d3fd33e06a67cac2c103c5df6267ba1576459c775916e` |
| `piano-remover/models/BS-Roformer-SW.yaml` | its config | [download](https://github.com/nomadkaraoke/python-audio-separator/releases/download/model-configs/BS-Roformer-SW.yaml) | 5 KB | `b558996f1e25eb48798bd6502505a5de94c4f966d6edfb1a0420f06cc40b501a` |
| `piano-transcriber/models/transkun-2.0.pt` | [Transkun 2.0](https://github.com/Yujia-Yan/Transkun), finds notes | inside the installed `transkun` package | 56 MB | `50a80010effc2a59ffcd068a95cd2b29bd7f23a27a3515bc3ccd209c89a3d44c` |
| `piano-transcriber/models/transkun-2.0.conf` | its config | inside the installed `transkun` package | 1 KB | `d3d989214eb148230ee5df476d994dcde6af595904d3f968f1221d2e3bea5ac6` |
| `piano-transcriber/models/bytedance-piano.pth` | [ByteDance Piano Transcription](https://github.com/bytedance/piano_transcription), finds notes a second time as a cross-check | [Zenodo](https://zenodo.org/record/4034264) | 172 MB | `c3fa9730725bf4a762f1c14bc80cd5986eacda01b026f5a4a2525cd607876141` |

Licenses: Transkun is MIT. The ByteDance weights are CC BY 4.0. The BS-Roformer SW weights are [listed with an unknown license](https://huggingface.co/enerjazzer/BS-ROFO-SW-Fixed), so check before any commercial use.

## Setup

Install the missing programs from the table first and open a new terminal so PATH is updated. Then run this in PowerShell from the repository root. It needs about 10 GB of free disk space.

```powershell
uv venv --python 3.12 piano-remover/.venv
uv pip sync --python piano-remover/.venv/Scripts/python.exe --extra-index-url https://download.pytorch.org/whl/cu128 --index-strategy unsafe-best-match piano-remover/requirements.txt

New-Item -ItemType Directory -Force piano-remover/models, piano-transcriber/models | Out-Null
curl.exe -fL -o piano-remover/models/BS-Roformer-SW.ckpt https://github.com/nomadkaraoke/python-audio-separator/releases/download/model-configs/BS-Roformer-SW.ckpt
curl.exe -fL -o piano-remover/models/BS-Roformer-SW.yaml https://github.com/nomadkaraoke/python-audio-separator/releases/download/model-configs/BS-Roformer-SW.yaml
curl.exe -fL -o piano-transcriber/models/bytedance-piano.pth "https://zenodo.org/record/4034264/files/CRNN_note_F1%3D0.9677_pedal_F1%3D0.9186.pth?download=1"
Copy-Item piano-remover/.venv/Lib/site-packages/transkun/pretrained/2.0.pt piano-transcriber/models/transkun-2.0.pt
Copy-Item piano-remover/.venv/Lib/site-packages/transkun/pretrained/2.0.conf piano-transcriber/models/transkun-2.0.conf
```

Verify the setup:

```powershell
Get-FileHash piano-remover/models/BS-Roformer-SW.*, piano-transcriber/models/* | Format-List Hash, Path
piano-remover/.venv/Scripts/python.exe -c "import torch; print(torch.cuda.is_available())"
piano-remover/.venv/Scripts/python.exe piano-transcriber/transcribe.py --test
```

The hashes must match the table. The last two commands must print `True` and `ok`. `node --test test.mjs` runs all tests, including this last one. The first separation also downloads a small model list, so it needs internet access.

## Run

Run `node server.mjs` from the repository root, or let the user double-click `start.cmd`. The server prints its addresses on port 8787. Without lessons the page says so.

The server answers only on private local networks and has no password, so use it on a trusted network. Other devices on the same network can open the printed address.

## Add a song

1. **Recording.** Create a folder in `lessons`, for example `lessons/my-song`, and put exactly one MP4, MOV, MP3, M4A, WAV or FLAC file in it. Folder names may use letters, digits, spaces, hyphens and underscores. For Safari, use MP4 with H.264 video.
2. **Separation.** The running server finds the folder within a few seconds, writes six audio versions to `mixes` and creates an empty `lesson.json`. Wait for `Ready for transcription` in the server output. If it fails, fix the cause and restart the server. If the server skips a folder, it prints the reason once.
3. **Notes.** Run

   ```powershell
   piano-remover/.venv/Scripts/python.exe piano-transcriber/transcribe.py lessons/my-song
   ```

   Both models listen to the isolated piano, and Transkun also listens to the original. A note is kept when at least two of the three passes heard it. Doubtful octaves are compared by loudness. The result is `notes.json` with `notes` and `doubtful`, each a list of `[seconds, midi, velocity, passes]`, and `pedal`, a list of `[down, up]` times for the sustain pedal, also by a vote of two passes. It takes about 1.5 minutes per song on an RTX 3090.
4. **Lesson.** Read [AGENTS.md](AGENTS.md) (in Ukrainian) and turn `notes.json` into `events` and `sections` in `lesson.json`: split the hands, name the chords, mark the sections, then check the whole song musically. Copy `pedal` as it is and `velocity` as the loudness of each note. Fill in `title`, `artist`, `version` and `description`.
5. **Check.** Reload the page. If `lesson.json` breaks a rule, the lesson is marked `Broken` in the list with the reason. Press S on Transcription to hear only the written notes. The lesson stays a draft until the user has checked all of it at the piano.

## Add a guitar song

Create a folder in `guitar` named the way the song should appear in the list, for example `guitar/Metallica - The Outlaw Torn`, and put exactly one recording in it. The rules for names and formats are the same as for lessons. The running server separates it on its own and prints `Ready to play`, then reload the page. There is nothing to transcribe.

The model cuts out all guitars as one stereo track. `cut.py` then splits that track by position: what both sides play alike becomes Guitar centre, usually a solo, and the rest is Guitar left and Guitar right. This works for songs with the guitars panned to the sides. To separate a song again, delete its `tracks` folder.

The page has the video, Mute and Solo for each channel, an A and B loop and one overall volume. It remembers Mute and Solo for each song, and the volume for all songs together.

## Lesson format

`lessons/<name>/lesson.json`, a minimal working example:

```json
{
  "title": "My Song",
  "artist": "Artist",
  "version": "Live",
  "media": "my-song.mp4",
  "midi": "my-song.mid",
  "end": 12.5,
  "introEnd": 0,
  "description": "Draft.",
  "pedal": [[1.3, 5.6], [5.8, 12.5]],
  "sections": [[0, "Verse 1", "The left hand holds an octave."]],
  "events": [
    [1.2, [36, 48], "C", [60, 64, 67], [[70, 66], [72, 75, 90]]],
    [3.4, 0, "C", [64], [[], [80]]],
    [5.6, [41, 53], "F", [60, 65, 69]]
  ]
}
```

- `events`: `[seconds, left hand, chord, right hand, loudness]`. Times count from the start of the original recording and strictly increase. Notes are MIDI numbers from 21 to 108, and 60 is middle C.
- The left hand is one number or a list. `0` for the left hand or `[]` for the right hand keeps the previous notes. The first event needs both hands.
- `loudness` is optional: `[[left], [right]]`, one number from 1 to 127 for each note in the same order. Take it from `velocity` in `notes.json`. It shapes Transcription and the MIDI file.
- `sections`: `[index of the first event, name, hint]`. The first section starts at event 0.
- `pedal`: optional, `[[down, up], ...]` in seconds, in order and without overlaps. Without it the Pedal lamp is hidden and notes stop at the next attack.
- `end`: when the last chord ends, later than every event. `introEnd`: index of the first event after the intro.
- `countIn`: optional, seconds of the clicks before the first event, usually one bar: `[0.2, 0.45, 0.7, 0.95]`. Take the beat from the first bars of this recording. Times may be negative when the piano enters at once, then the recording waits for the clicks. Without it the Play through button is hidden.
- `pairs` is optional and adds two loops for comparing two intro phrases: `[[first event index, end in seconds], [first event index, end in seconds]]`. It needs at least two sections.
- `map`: optional, the plain harmony for Chord map: `{"tip": "...", "chords": [[index of the first event, name, [left], [right]], ...]}`. The first chord starts at event 0 and each one lasts until the next. Write it by hand after reading the whole song, see AGENTS.md. Without it the Chord map switch is hidden.
- `media`: file name of the original recording in the same folder. `midi`: file name for the MIDI download.
- `verified`: set to `true` only after the user confirms the whole lesson at the piano.

Note lengths are not stored. Reload the page after editing a lesson.

## Player

- Bright keys are being played now. Pale keys are the other notes of the same chord.
- Left hand and Right hand show a hand and play it in Transcription. Turned off, the hand is hidden and silent. The recording and the MIDI file keep both hands.
- Chord map shows one plain position for each chord and holds it until the chord changes. Yellow keys are the notes the player adds on top, bright while they sound. It changes only what is shown, not Transcription or the MIDI file.
- Piano, Vocals and Rest are the channels of the recording. Transcription plays the written notes with a piano sound and has its own volume.
- M mutes a channel. S plays only the solo channels, even muted ones.
- Volume changes everything together: the recording, Transcription and the clicks. All lessons share it. On iPhone and iPad it does not change the recording, use the buttons of the device.
- The Pedal lamp is lit while the sustain pedal is down. Transcription and the MIDI file use the same pedal.
- Play through turns the piano off, starts the song from the beginning and counts you in with clicks. The clicks stop at the first note.
- Each lesson remembers its own channels, Transcription volume, hands, speed, position and loop in the browser.
- Space plays and pauses. The left and right arrow keys step through the attacks.
- Drag A and B to set a loop. Loop chord repeats the current chord. Speed goes from 0.5× to 1×.
- `MIDI ↓` downloads both hands as a MIDI file.

`node server.mjs my-song --offline` writes `lessons/my-song/my-song-offline.html`, one large file with the recording inside that works without the server. One file holds about 380 MB of media. If the separated tracks do not fit, only the original recording is included.

## Files

| Path | Purpose |
|---|---|
| `server.mjs`, `prepare.mjs` | server, and automatic separation of new recordings |
| `player.html` | the player |
| `guitar.html` | the guitar mixer |
| `test.mjs` | tests for the lesson rules, the MIDI file, network access, seeking, sound length, the guitar split and the transcriber |
| `piano-samples/` | piano sound for Transcription, already included, by Alexander Holm, [CC BY 3.0](piano-samples/LICENSE.txt) |
| `piano-remover/cut.py` | audio separation, also usable on its own, see `--help` |
| `piano-transcriber/transcribe.py` | note detection |
| `AGENTS.md` | rules for making a lesson |
| `ARTISTS.md` | playing habits of artists, created by the agent, not in git |
| `lessons/`, `guitar/` | the user's lessons and guitar songs, not in git, so back them up separately |
