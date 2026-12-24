# Audio

All sound is synthesised in WebAudio, except one 9 KB NOAA humpback excerpt (`ATTRIBUTION.md`), fetched only
at sites where humpbacks go. The way things sound lives in `src/audio`; only volumes and the master chain are
in `src/core/config/audio.ts`.

## Parts

| File             | Job                                                                              |
| ---------------- | -------------------------------------------------------------------------------- |
| `AudioSystem.ts` | Browser side: unlock, pause, hidden tabs, iOS interruptions, volumes, captions   |
| `SoundWorld.ts`  | Decides what sounds when: bus events in, phases `line`, `fall`, `dive`           |
| `AudioEngine.ts` | The graph: buses, ducking, the space (convolution), compressor, limiter, ceiling |
| `dsp.ts`         | Pure functions that compute textured sounds and impulse responses                |
| `Bank.ts`        | Builds those sounds a piece at a time in idle moments; several takes of each     |
| `voices.ts`      | `playTake`, `playTone`, `Layer` (a steered loop); `Drone.ts` is a steered chord  |
| `Descent.ts`     | The surface, the Line and the Fall                                               |
| `Ping.ts`        | The ping, terrain echoes and object returns                                      |
| `Cues.ts`        | The find, hull stress, contact, lamps, tanks, camera                             |
| `BoatSound.ts`   | Hum, thrusters, tanks, water over the hull, recording                            |
| `Ambience.ts`    | Vents, wrecks, ice, reef, whales, the ground, by distance and bearing            |
| `Score.ts`       | Sparse generated phrases, tension, release                                       |
| `sites.ts`       | What each site sounds like. Shared code never asks which site it is              |

## Events

`line:depth` (home) · `descent:start`, `descent:depth`, `descent:milestone`, `descent:arrive` · `sonar:ping`,
`sonar:return` · `moment:start`, `moment:tension`, `moment:end` · `scan:*` · `sub:*` · `env:trench`.
Shapes are in `src/core/EventBus.ts`. Notes for whoever emits them:

- **Echo timing.** Send each `sonar:return` at once or when the light reaches the object. Sound is timed from
  the ping (`2 x distance / 300 m/s`, at most 4 s), or plays at once if that has passed. Real sound in seawater
  is five times faster, too quick to hear 100 m as a delay.
- **The Fall.** `descent:start` unpauses audio and panels do not sink it until `descent:arrive`. If
  `descent:depth` stops for 4 s of dive frames, the fall is treated as over.
- **Levels.** Nothing starts, stops or jumps at once. A panel or the pause menu sinks everything to 0.3 over a
  second and the place plays on behind it; a hidden tab fades out and then suspends; leaving the page fades
  with the picture. All of it is the master gain in `AudioSystem.fadeMaster`.
- **Home.** `createHomeAudioSystem()` in `src/app/systems/audio.ts` must be in the home system list. Home and
  the dive share one AudioSystem in one page: dispose of home after the dive has initialised and the sound
  carries across. A page load in between needs a new gesture on iOS; the fall is then joined part way.

## Mix

```
outside -> duck -> depth low-pass -+
sub -> duck -----------------------+-> effects volume -+
sonar, ui -------------------------+                   +-> compressor -> limiter -> ceiling -> master
music -> duck -> music volume -------------------------+
sends (after volumes) -> space ------------------------+
```

The master volume is after the limiter, so it never changes the balance. A ping lowers the water and the score;
a find sinks the score by about 6 dB over a second and a half and lowers the water and the boat gently. The audio context keeps running while a find's picture is up. Everything tonal is in D. Low notes carry strong overtones, because a
phone speaker plays little below about 350 Hz.

## Measuring

```
node tools/audio/render.mjs --out <dir> [--only fall,ping] [--jobs 6]
node tools/audio/timeline.mjs <dir>/report.json [filter]
```

This runs the real sound code in an OfflineAudioContext at the default volumes and writes a WAV, a
spectrogram and a row in `report.md` for each scene: integrated and momentary loudness (BS.1770-4), true peak,
loudness through a phone speaker, spectrum, clicks, voices and audio-thread cost. Use `--jobs 1` on an idle
machine for cost. Shrimp are reported as clicks; they are.

Levels aimed for (LUFS, momentary, default volumes): ping -14, find -19, find at a wreck -20 to -24, slap and
biggest groan -18, a site at rest below -40.

## Where the sounds come from

- Bubbles ring at the Minnaert frequency; the model is van den Doel's (ACM TAP 2(4), 2005). The damping
  coefficients were written from memory and have not been checked against the paper.
- Groans, creaks and ice are stick-slip driving a resonant body.
- Sperm whale clicks are [pulses a few milliseconds apart](https://arxiv.org/html/2401.00900v1), from sound
  bouncing inside the head.
- Black smokers make [a broadband rumble with tones in it](https://www.washington.edu/news/2007/02/05/good-vibrations-from-deep-sea-smokers-may-keep-fish-out-of-hot-water/)
  (Crone and others, 2006). The game has the rumble, not the tones.
- Ice chirps fall because [high flexural waves travel faster](https://www.ioa.org.uk/system/files/publications/D%20BENJAMIN%20REEDER%20JE%20JOSEPH%20CM%20WILMINGTON%20TB%20HUDSON%20FLEXURAL%20WAVES%20GENERATED%20BY%20COHERENT%20SOURCES%20IN%20ARCTIC%20SEA%20ICE.pdf).
- Challenger Deep is quiet here by choice. [NOAA's recording](https://www.noaa.gov/media-release/seven-miles-deep-ocean-is-still-noisy-place)
  is full of distant earthquakes, whales and ships, so do not claim in text that it is silent.
