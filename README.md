# Loom

**Play the melody. Weave the cloth.**

**Play it:** https://loom-weave-game.netlify.app

![Loom cover](docs/cover.png)

Loom is a rhythm game you play in the browser. Every note you play throws a shuttle across a loom. Play the melody on the beat and it weaves a cloth: the lane you play is the treadle, so a melody that climbs and falls weaves diamonds. Rush a note and the thread slips a step. Miss one and the cloth keeps the gap, and the song plays on without that note. When the song ends, the cloth is yours: save it as a picture.

- Four songs ("bolts"): **Linen** (84 bpm, quarter notes), **Cochineal** (100 bpm, eighth notes), **Madder** (116 bpm, off-beat picks) and **Walnut** (126 bpm, runs of eighths).
- Keys **D F J K**, or tap a lane on a phone or tablet. The help button holds the rules and the timing offset.
- The look is the loom itself: the screen is a warp of naturally dyed threads (madder, weld, walnut, cochineal and flax), each song is a band woven across it, and every hit throws a shuttle across the warp to lay its row. Type is Anybody (OFL), self-hosted; icons are Lucide.
- Every sound is synthesized live with Web Audio: plucked melody, reed-organ chords, a beater thump for the kick and a brushed shuttle for the shaker. No audio files.
- Timing follows the music you actually hear (the audio clock's output timestamp), with an offset slider for Bluetooth headphones.
- The band answers your playing: at 8 in a row the bass starts answering on the off-beats and the shuttle gets louder; at 16 a quiet harmony note joins every pick and the beater adds a pickup; the chords brighten as the run grows. A miss snaps a thread and drops the band back to bare.
- **Hear your cloth:** when the song ends, the game plays back the melody you actually wove over the band, with a playhead running down the cloth. Gaps are silent and slipped notes land early or late.
- Your best cloth for each song replaces the sample swatch on the menu.

## How the weave works

The warp is threaded on four shafts in a pointed draft, 1 2 3 4 3 2. Each lane lifts two neighboring shafts (a 2/2 twill tie-up), so:

| You play | The cloth shows |
|---|---|
| Lanes walking up and down | Diamonds and zigzags |
| One lane again and again | A straight stripe |
| A perfect pick | The row lies true |
| An early or late pick | The row slips one thread left or right |
| A miss | A gap where the warp floats bare |

Each song changes weft color every eight bars, so a finished bolt has three bands. A perfect run weaves the song's clean pattern. Every real run is a little different, and the flaws show exactly where.

| Start | Weaving | A perfect bolt | A rough bolt |
|---|---|---|---|
| ![Menu](docs/shot-menu-1440.png) | ![Playing](docs/shot-play-1440.png) | ![Result](docs/shot-result-1440.png) | ![Sloppy result](docs/shot-result-sloppy.png) |

## Run it

```sh
pnpm install
pnpm dev        # http://localhost:4321
pnpm test       # unit tests, type check and production build
```

`pnpm build` writes a single-file game to `dist/` (the script is inlined and every link is relative), so it runs from any folder, subpath or sandboxed iframe on a static host.

### Headless checks

```sh
pnpm build
node scripts/browser-check.ts perfect cochineal shot.png 1440 900   # the test bot plays the whole song
node scripts/browser-check.ts sloppy madder shot.png 390 844      # a sloppy bot, on a phone-sized window
node scripts/browser-check.ts menu x menu.png 1440 900
node scripts/browser-check.ts cover x docs/cover.png 1500 1000   # regenerate the cover
node scripts/browser-check.ts audio x out.png 600 400            # render every instrument offline and check the level
```

The bot is turned on with `?bot=perfect` or `?bot=sloppy` and `&auto=<song>`; it never touches saved bests.

Screenshots for the README, the cover and the social image come from muted headless Chromium on a fake clock, so a whole song takes seconds:

```sh
node scripts/shots.mjs docs-new docs     # README shots, cover.png and social.png
node scripts/shots.mjs shots after       # every screen at 390 and 1440, with and without reduced motion
```

Add `&clock` to a bot URL to have the bot play on the audio clock, the way a player does.

## Custom sounds (optional)

Drop recorded sounds (for example made with ElevenLabs Sound Effects) into `public/samples/` with a `manifest.json`:

```json
{ "pluck": { "file": "pluck.mp3", "midi": 69 }, "kick": "kick.mp3", "shaker": "shaker.mp3" }
```

`pluck` is the melody note (give the pitch it was recorded at as a MIDI number; 69 is A4) and is retuned for every note. `kick` replaces the beater thump and `shaker` the shuttle brush. Anything missing or broken falls back to the synth. No code change needed.

## Files

- `src/lib/songs.ts`: the four songs, written as bars of eight steps, and the chart builder
- `src/lib/judge.ts`: timing windows (50 ms perfect, 110 ms slipped), scoring and grades
- `src/lib/cloth.ts`: the draft, the tie-up and the cloth renderer
- `src/lib/audio.ts`: the synth
- `src/lib/clock.ts`: the guard that keeps the band from scheduling a sound in the past
- `src/scripts/game.ts`: the loom screen, input, scheduling and results

## Credits

Made by David V. Kimball with Claude Code (Anthropic) as the coding tool. MIT license. Motion (MIT) animates the menu and results; the fiber texture uses the CSS-Tricks grainy-gradient technique; type is Anybody (OFL) and icons are Lucide (ISC). Sources and licenses are in [CREDITS.md](CREDITS.md).
