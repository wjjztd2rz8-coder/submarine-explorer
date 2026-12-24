# Bathyline: winter plan (2026-12-23 to 2026-12-26)

The one source of forward work. The November sprint plan is in
`plan/archive/DIRECTOR-2026-11-sprint.md`. Older plans, contracts and conventions are
history: follow them only where they still help.

## Owner's brief (2026-12-23)

Take the game as far as possible: "a real, publishable, impressive game worth sharing to the
world", as complete as possible by January 3, with updates along the way. High performance
(120+ fps estimated on an M1 Mac), easy startup, fun play, genuinely interesting facts.
Rules are suggestions. "Extreme artistic direction, changing a lot ... No strong limits."
Models: Gemini Neon (Cursor) for copy, Sonnet for simple tasks, Opus for the rest.
Cursor limits are tight.
Answers the same day: publish milestones to the live site once gated and played (yes); itch.io
not for now; the name is the director's choice (kept: Bathyline); keep the current address.

## Scope change (owner, 2026-12-23 evening): finish by December 26, extreme 80/20

Everyone does the minimum work that drives most of the value. MVP-level checking. Cut use of
CI and of the Linux box by at least half; it has 12 threads, use at most 10 in total.

- **In:** milestone 1 (home, fall, dark, ping, models, words, sound) live on Dec 23 or 24 with a
  test path for the owner; W3 interface restyle, small (type, find card, closing screen, less
  HUD); W4 reduced to four or five moments sharing one small framework (Blake lights out,
  Monterey avalanche, Endurance name, Challenger touchdown, Hudson whale); W8 as a half-day
  pass (triangles, load time, a frame-rate readout the owner can use on a Mac); share image,
  README and final fixes from the owner's playtest on Dec 26.
- **Maybe:** W10, one Blender-baked hero (Titanic bow), only if the owner still finds the models
  weak after milestone 1.
- **Out:** the other eight moments, itch.io, store page, trailer, any new sites.
- **Checks:** `tools/playtest/gate.sh` (static, build, 38 core unit files, three keyboard dives
  and one touch dive) before a push. All 13 sites once, before the final release. One workflow
  builds, runs the core units and deploys. No browser tests in CI. Write a test only for
  something that broke a real player.
- **Load:** at most two builders at once, four threads each.

## What was wrong (played 2026-12-23, build `228765fc`)

- A dive is about 60 s of "follow the marker, hold G". One verb on 13 sites.
- You start beside the target. The 3,800 m of ocean above Titanic never happens.
- The deep is evenly lit grey-brown. Nothing glows, nothing is hidden, nothing is scary.
- The HUD is monospace boxes; "?" pills litter the view.
- Several finds show empty sand (missing piece, debris, plaque) or a camera inside rock (Beehive).

## Direction: the line down

One idea carries the whole game: **a line from the surface to the bottom of the sea.**

1. **The Line (home).** The ocean to scale, 0 to 10,935 m, scrolled vertically. Light dies as
   you scroll. Each site hangs at its true depth. No menu page, no briefing modal.
2. **The Fall.** Choosing a site drops you down the line in the sub: 25 to 45 s, controllable
   (look around, hold to fall faster, skip at any time), with true milestones passing by.
3. **The Dark.** Below about 200 m the water is black. You see what your lamps reach.
4. **The Ping.** The core verb. A wave of light expands from the sub over terrain and wrecks,
   drawing contours and silhouettes that fade over some seconds. You find things by pinging,
   then approach and light them. It replaces the "?" markers.
5. **The Find.** Holding a subject in the lamps records it: cinematic camera, one astonishing
   true fact in large type.
6. **The Moment.** One signature event per site with its own verb (table below).
7. **The Return.** A short closing screen with a shareable card; the site is now lit on the Line.

**Look.** Chiaroscuro. Near-black blue water, lamps just warmer than daylight (about 5000 K; 3200 K turned every
site into desert), cold bioluminescence.
Real contrast: most of the frame may be dark if the lit part is beautiful. Bloom on true
emitters only. References: BBC Blue Planet II "The Deep", Schmidt Ocean Institute ROV footage,
the films The Abyss and Underwater.
**Type.** Source Serif 4 for titles and facts, DM Sans for everything else. No monospace.
**Interface.** One hairline depth line on the left edge with the sub's tick on it, one line of
guidance, nothing else by default. Elements appear when needed and fade.
**Tone.** Quiet, exact, a little awed. Wrecks with dead are treated with respect: no jokes, no
scores there.

## Signature moments

| Site             | Moment                                                                                               |
| ---------------- | ---------------------------------------------------------------------------------------------------- |
| Titanic          | Out of the dark: the bow resolves from nothing as you approach; follow the debris trail to the stern |
| Lost City        | Mirror pool: rise under the flange and see the upside-down pool of hot fluid                         |
| Great Blue Hole  | Sink through the hydrogen sulfide cloud at 90 m; sight goes, only the ping works                     |
| Beebe            | Thermometer: hold a probe steady in a 400 °C smoker                                                  |
| Monterey         | Avalanche: a turbidity current comes down the canyon; outrun it                                      |
| Endurance        | Read her name: rake your lamp across the stern until ENDURANCE stands out                            |
| Kamaʻehuakanaloa | Tremor: the pit shakes and rocks fall as you descend into Pele's Pit                                 |
| Hudson           | Whale: a sperm whale's clicks answer your ping; find it                                              |
| Challenger Deep  | Touchdown: the last 100 m in silence, set down softly, lamps on, amphipods arrive                    |
| Bismarck         | Trace the slide scar up the slope from the hull to where she struck                                  |
| Axial            | Eruption: new lava breaks out along the caldera floor                                                |
| Blake            | Lights out: switch the lamps off and the reef glows                                                  |
| Hunga            | Before and after: the 2022 eruption drops the caldera floor around you                               |

Anything invented or staged says so once, in the Journal, not in the play text.

## Rules for every work package

- Judge by playing it and by looking at captures yourself. Never report done from tests alone.
- True facts only, each with a source in the site's guide. Never invent one.
- Tests that pin wording, layout, look or a retired feature: delete or rewrite them freely.
  Tests that catch real breakage: keep them passing.
- Performance budget at default quality: under 250 draw calls, under 700k triangles, no
  allocation-heavy frame work, no shader compile during play. M1 target 120 fps at
  1440x900 points with the default resolution scale.
- No new runtime dependency without a strong reason; first dive playable within 3 s on 20 Mbit/s.
- Everything works by keyboard and mouse, by touch in portrait (390x664), and by gamepad.
  Reduced motion and captions are respected.
- Measurement scripts finish in about a minute; run independent checks side by side. Timing
  measurements need the GPU alone: wrap them in `flock /tmp/bathyline-gpu.lock`.
- Only the director runs `tools/playtest/gate.sh`, merges to main and pushes.

## Work packages

Status is kept in the State section.

- **W1 The Line and the Fall** (Opus): home, dive selection, descent, arrival.
- **W2 The Dark and the Ping** (Opus): lighting, water, grade, lamps, sonar ping, find flow.
- **W3 Interface** (Opus): type, HUD, find card, closing screen, share card, settings, touch.
- **W4 Moments** (Opus): moment framework, then all sites.
- **W5 Models** (Opus): empty finds get real subjects; wreck, vent and creature quality.
- **W6 Words** (Gemini Neon, then a source check by Sonnet): facts, milestones, hooks, UI copy.
- **W7 Sound** (Opus): the fall, the ping and its echo, creaks, whales, a score that thins with depth.
- **W8 Speed** (Opus): M1 estimate, GPU cost, bundle, load time, hitching.
- **W9 Release**: play reviews by fresh eyes, README, trailer frames, share text and preview
  image for the live site. No itch.io build for now.

## State

- 2026-12-23 12:33: W1, W2, W5 (Opus) and W6 (Neon) launched. Baseline gate on the old build:
  all green, 5,013 units, 13 keyboard and 6 touch dives (`.cache/winter/gate2`).
- 12:45: W6 done on `t3/submarine-game-content-writing`; W6b (Sonnet) checks its sources and
  edits it; merge W6b's branch, not W6's. W7 (Opus) launched.
- 13:35: W6b merged (source-checked; about 40 claims corrected). Claude window at 13%, resets
  17:20; a one-off task at 17:24 resumes any package that stalled.
- 13:41: W7 merged. To wire when W1 and W2 land: `createHomeAudioSystem()` into the home system
  list (dispose of home only after the dive has initialised); `sonar:return` events with `kind`.
  For W8: the site reverb is built on the main thread (49 to 135 ms under load); move it off or
  hide it in the fall. Echo speed is slowed about 5x on purpose: say so in the Journal. Copy must
  not call the trench silent. The Journal and store text still say "GMRT": put it in plain words.
- 13:56: W2 merged (looks superb). Gate running in `.cache/winter/gate3`. To chase: find card says
  "0 of 8" after a find; Beebe's plume glows orange like fire (wrong: smoke is dark, only the
  orifice may be warm); triangles over budget (Titanic High 2.1M, Monterey Medium 1.3M) for W8;
  Blue Hole eastern gallery light patch; coarse contour corners at Beebe; Endurance hull too pale,
  anchor recess flat black, Beehive camera too close (W5). W1 and W5 must merge main first.
- 17:20: gate3 green for play and units (13 + 6 dives, 4,451 units). Owner: sounds "awesome",
  lines "look promising", models may hold the look back. W1 and W5 resumed after the limit reset
  with corrections. Milestone 1 = W1 + W2 + W5 + W6 + W7. With it goes a **test path** page:
  ordered steps, each with what to see, hear and feel, and a place for the owner's reaction.
  Take that feedback before the next big visual changes.
- W10 Hero models (new): prototype one hero (Titanic bow) sculpted and baked in headless
  Blender to a small GLB; compare side by side in the game before converting others.
- Next: merge in the order W5, W1; then W3 and W4 in parallel; then W8, W9.
- 17:35: scope cut to Dec 26. Unit suite cut from 199 files (506 s) to 38 (5 s); all Playwright
  specs, golden and Codex tooling removed; three workflows removed, one left.
- 18:00: W1 merged (gate4 running). Scanner: animals no longer record by themselves before a
  dive's first find. W3 (small) launched so it ships in milestone 1; W5 still working. Then: merge
  both, gate, push, test path page. Known: Blue Hole stalls 0.3 to 0.5 s in its fall (stalactite
  build); fall into Titanic peaks at 790k triangles; quiet stretch 2,100 to 3,000 m.
- 18:20: W5 merged (all 66 finds have a subject; Titanic High 683k triangles). Lamps cooled and
  deep sediment greyed. W4 (five moments) launched; it merges after milestone 1. Still weak: Blue
  Hole eastern gallery light patch, tubeworms at Beebe that do not belong there, Hudson, Monterey
  and Axial over 700k at Medium, Blake 280 draws.
- **Dec 23, 18:20, milestone 1 live.** W3 merged, gate passed (1,248 units; 3 sites by keyboard, Titanic by touch, 0 errors). Fixed the Blue Hole start (it fell back to 3.8 km out; the crowded-primaries rule in `Spawn.ts` is now a preference). All 13 sites start 106-240 m from their first target. `?fps=1` shows a frame-rate readout. Test path for the owner: https://claude.ai/artifact/HdsTPiBx7v5Kaac4orA41V. 378 old test-output folders deleted (owner OK).
- **Next:** review and merge W4 (signature moments), then W8 (speed; also: ping turns Beebe smoke solid white). Hold big changes until the owner's test-path feedback. Before release: all-13 gate.
- **Dec 23, evening: W4 merged and published** (gate6: 1,248 units, 5 moment sites by keyboard, Titanic by touch, 0 errors). Running: whale and ping white-out fixes (W4 thread), W8 speed pass (worktree). Then: owner feedback, all-13 gate, final.

### Dec 23, late: W4 follow-up merged and published

- The ping no longer floods things the lamps already light. Smoke, silt and event clouds take no ping.
- Hudson's whale is a true 16 m, dark slate, and passes about 5 m from the boat. Blake's glow is up about 4 s after lamps off.
- gate7 passed: Hudson, Monterey, Endurance, Challenger, Beebe by keyboard, Titanic by touch; 0 errors.
- Still open: W8 speed pass, the owner's playtest feedback, copy tidy, final gate at all 13 sites.

## Owner playtest, Dec 23 evening (Mac, Firefox): what they said and what we do

Loved: the Line ("awesome"), pings ("great"), Titanic (favourite: detail, interest). Phone fine.
The answer column is the director's decision; a builder may find a better route to the same result.

**W11 Screens** (home, Your sub, closing, share, pause):

- No sound until a click. Start at once where the browser allows it; where it blocks sound, open on
  a title over the live scene with one large button that starts sound and the dive list.
- Remove the subtitle under "Bathyline".
- Journal, Free dive, Daily dive, Your sub, Settings, Controls are "very ignorable" floating above a
  huge Dive button. Move them to the left as a real menu with weight. Same for the closing screen's
  Share, Back, Keep exploring, Dive again, Journal: Share and the dive list become real buttons.
- Ocean facts on the Line look exactly like dives. Make them unmistakably different at a glance.
- Finding a dive was slow, twice ("should never be an issue"). Add an always-visible list of all
  dives by name that goes straight to each one.
- "Back to the Line" means nothing to players: say "All dives". Never use "the Line" in play text.
- Your sub: show every sub, not only one, and which dives use it.
- Share picture is "cool but generic", the same however you dived. Make it theirs: their own find
  photograph and a drawn depth trace of their real dive with their finds on it, count and time.
- They could not tell how to end a dive (used Esc, Surface and debrief), and it jumped to the end
  screen. A visible way to surface at all times, and a fade up through the water into the end screen.

**W12 Dive feel** (controls, lamps, finds, sound):

- No cue to press E. After pressing Space to go up they could not tell how to go down.
- Finds are recorded by accident, and the lamps swing off the heading without warning. Recording
  becomes deliberate: near a subject its name and "Hold E" appear; only holding swings the lamps to
  it and records it. A tap of E stays the ping. Touch: the Ping button becomes hold-to-record.
- In a find's picture the light moves as the camera orbits. The sub is still, so the light must be.
- Music cuts off at a find: jarring. It should sink gently under the chord and come back.
- The held note in the home music is a bit loud.
- The sub pings by itself at random: annoying. Remove every automatic ping after the arrival one.

**W10 Models** (goes ahead):

- "Models are better but there is still ground to be made": visible texture repeats; surfaces flat
  and lifeless, "slightly colored in" to suggest texture that is not there.
- Titanic's bow floats in a ditch much wider than the hull. Mud must be banked against the plating.
- The sub's lettering floats off the hull and vanishes at some angles; its paint edge is stair-stepped.
- A jellyfish on the way down reads as "sea garbage": a bell, a thick blue ring and one thread.
- Beebe's vents feel tiny beside the sub. Check against real heights.

**W8 Speed** (added): Firefox on a Mac is locked at 60 with 10 to 15 hitches, mostly mid-dive;
Blue Hole hitches badly in its dive. The readout vanished during the dive.

- W11 (screens) merged and published after gate8 (Titanic, Blue Hole, Titanic touch; 0 errors). Running: W12, W10, W8. W12 merges next; it may touch `reveal.ts`, `photo.ts`, `systems/audio.ts` too.
- W12 (dive feel) merged and published after gate9 (Titanic, Blue Hole, Beebe, Titanic touch) and all five moments; 0 errors. The hull warning now shows only past the rating and never in a moment. Running: W10, W8.
- W8 (speed) and W10 (models) merged and published after gate10 (Titanic, Bismarck, Beebe, Blue Hole, Blake; Titanic touch; 0 errors). The bow rail gap is sourced: about 4.5 m fell from the port bow, seen in 2024.
- Running: W13 (Neon), the last hitches, on `cursor`. Next: W14, the sub at half size with the camera closer (owner: "half size is great"), after the 22:20 budget reset. Then: Bismarck's find text says "nearly five kilometres" beside a 4,191 m depth (reword without a depth), GMRT in plain words, slowed echoes in the Journal, README and share image, all-13 gate, final State.
- W13 (Neon) merged after gate11 (Titanic, Monterey, Hudson, Blue Hole; Titanic touch; 0 errors). Firefox here: no frame over 50 ms in the fall or dive at its four sites; my own run at Hudson had one of 55 ms in the fall. One 100 ms gap remains while loading, behind black. Mac not tested. The sub's hull build (45 to 60 ms) is the last unsliced piece.
- 22:24: W14 (sub at half size, camera closer) and W15 (model finish: rusticles, anchors, torn bow end, Hudson rock, Blue Hole light patch, Titanic triangles in play) launched. Then W16 words (Neon): Bismarck depth line, GMRT, slowed echoes, README. Then all-13 gate and release.
- W14 merged and published after gate12 (Titanic, Endurance, Beebe, Hudson, Challenger; Titanic touch; 0 errors). Rotate-your-phone message removed. W16 (Neon, words) running with W15.
- W16 (Neon) merged, not yet published: plain find names, README, Journal echo note. Challenger mud no longer burnt or striped; at most three control cues at once. Publish these with W15 after the all-13 gate.

### Dec 24, early: W15 and W16 published after the all-13 gate

- gate13: all 13 sites by keyboard, Titanic by touch, 1,246 units, 0 errors.
- W17 (Opus): volcanic outcrops at Hunga, Axial and Kamaʻehuakanaloa, Blake's coral hill. W18 (Neon): the seabed shader costs one 82 ms hitch in the Blue Hole fall, and one of 50 to 70 ms remains at the start of Titanic's.
- After those: gate, release, then only fixes from the owner's play. No more new work.
- W17 and W18 merged and published after gate14 (all 13 sites, Titanic touch, 0 errors). Neon slices the last set-piece builds (Hudson, Monterey, Titanic, the volcanoes). Then the final gate and State.

### Dec 24: final release

- Neon's last step merged and published after gate15: all 13 sites, Titanic touch, all five moments, 1,246 units, 0 errors.
- Firefox on this box: worst frame 33 ms at Hudson and 38 ms at Kamaʻehuakanaloa (15-second dives); Neon measured 45 ms or less in the falls at six sites. One gap of up to 100 ms remains while loading, behind black.
- Unproven: 120 fps on an M1 Mac; any sound by ear; a real browser sound block.
- Known weak: Titanic's torn decks, Hunga's rim slope, Endurance small on arrival, a dark share picture when nothing was found.
- From here: only fixes from the owner's play. No new work.

### Owner playtest, Dec 24 (Mac: Firefox, Chromium, Safari). "Final release" above is superseded

Screenshots: `.cache/winter/owner-1224/` in the main checkout. Finish by Dec 26. Extreme 80/20 still holds.

**W19 Speed on a Mac** (Opus 5.6; a full pass for every worthwhile win):

- 60 fps, but 17 hitches on the way down in Chromium (one of 950 ms), 36 to 39 in Firefox and Safari, 18 in a Blue Hole dive. This box shows almost none, so its numbers prove nothing about a Mac.
- The screen often flashes black. Suspect: `systems/quality.ts` resizes the canvas in `late.perf`, after the frame was drawn, which clears it; at a capped 60 fps the ratio steps down and back up for ever.
- The frame rate drops when scanning or looking round a model. Parts of the Titanic visibly pop in on approach.
- Loading took so long it looked broken.

**W20 The fall, arrival and camera** (Opus 5.6):

- The player can move the boat and camera on the way down: unnatural, spoils the reveal, makes the camera glitch. Lock both until the dive starts.
- At the Blue Hole the site is visible and the boat barely sinks while it is still "the fall": confusing.
- The camera bobs about by itself and fails to stay on the boat.
- Animals and boats pop into the home page with a jump. They should arrive gracefully.
- Find pictures: the Eastern stalactite gallery's camera is far too close (inside the rock). The Hold E mark floats off its subject.

**W21 Words** (Gemini Neon): the whole player text again: true, interesting, understandable. "This writing is terrible": a first sentence that sounds like a setup and has no link to the rest.

**W22 Interface, sound, caustics** (Opus 5.6): the Journal does not match the new design and cuts the music when opened; cues say WAD though S works; the Hold E ring breaks in two in Safari; the caustics in the Blue Hole flip between two patterns: make them organic.

**W23 Surfaces** (Opus 5.6, after W19): from afar, above all under a ping, ground and wrecks look flat and repeated; Titanic's china and bottles lie too neatly and too clean.

Liked: E controls, the closing picture, surfaces up close, the Start button is acceptable.

- W19 part 1 (black flash: resolution steps no longer clear the canvas) published after gate16 (Titanic, Blue Hole, Titanic touch; 0 errors). Running: W19, W20, W21, W22; then W23.
- W22 (Journal, sound fades, WASD, ring, caustics) published after gate17 (Blue Hole, Monterey, Blake; Blue Hole touch; 0 errors). The ring is unproven in Safari.
- The owner linked their MacBook Air. W24 (Opus) measures freezes there; W19 fixes from its findings, and each step is measured on the Mac. At the end, remove what we left on the Mac.
- W21 (Neon, all words checked and rewritten) published after gate18 (Axial, Beebe, Challenger; Titanic touch; 0 errors).
- Known, live: ragged ping lines on the far seabed when the resolution is scaled down (from the black flash fix). Fixed on W19's branch (`ffa9168d`), being measured on the Mac.
- W20 (locked fall, hand-over, calm camera, find framing, home entrances) published after gate19 (Titanic, Monterey, Hudson, Bismarck, Kamaʻehuakanaloa, Blue Hole; Titanic touch; five moments; 0 errors). Small windows: key cues still overlap the boat.
- W19 finished on its branch (`8d42ef32`); waits for W24's Mac numbers. W23 (surfaces) running.
- W19 part 2 (warm-up spread, no pop-in, clean scaled picture, Safari sharpness, Copy report) published after gate20 (Titanic, Blue Hole, Endurance, Lost City, Hunga, Hudson; Blue Hole touch; 0 errors).
- W24 on the Mac (M4 Air): one heavy lit shader costs about 130 ms to link and 70 ms on its first draw; 18 per dive. Time lost in the fall, before to after: Chromium 0.65 to 0.25 s, WebKit 1.28 to 1.05, Firefox 2.88 to 2.60 (Titanic). Next, W19 part 3: a third as many heavy shaders, half the size, built behind a still dark screen at the click; Titanic 39 to 25 s from click to control, Blue Hole 12 s.
- Owner's Mac: remove `.prof/` and the worktree there at the end.
- W23 (natural surfaces, softer ping, silted finds) and W19 step A (compact lighting model, shader source down 40%) published after gate21 (all 13, Titanic touch, five moments, 0 errors). Weak: Titanic's hull from afar is washed out by the lamps; a large pale plate behind the china.
- Left: W19 round two (merge shader variants, build behind a still screen, shorter click to control), measured by W24 on the Mac. Then a final gate, the owner's playtest, clean up the Mac, final State.
- W19 round two published after gate22 (all 13, Titanic touch, five moments, 1,262 units) and gate23 (Blue Hole, Titanic, Lost City, Blue Hole touch, on the last fix): 46 programs a dive, lit ones built behind the still "Falling to" picture, seabed meshed in workers, shorter falls. On the owner's Mac, cold, before the last fix: time lost in the fall at the Titanic Firefox 2.88 to 0.17 s, WebKit 1.28 to about 0.3, Chromium 0.65 to 0.12; click to control 26 to 27 s (was 38 to 40).
- Open: WebKit once ran at a steady 30 fps on a second visit, cause unknown. First key or click after entering by address can hitch about 0.17 s.

### State, Dec 24 midday: everything from the owner's playtest is live

- Measured on the owner's M4 MacBook Air, cold, build `a8d24299` (what is live, bar a test edit): 12 falls in three browsers, one frame over 50 ms (59, WebKit). Time lost, this morning to now: Firefox 2.9 to 3.4 s, now 0 to 0.08; WebKit 1.3 to 1.4 s, now about 0.1; Chromium 0.65 to 0.8 s, now 0 to 0.03. Click to control 26 to 27 s Titanic, 14 s Blue Hole.
- Titanic's bow, ratio 1.5, Chromium uncapped: 4.9 ms quiet, 4.6 ping, 6.2 turning (95th percentile 7.5). Room for 120 fps on an M4. An M1 is not measured, and neither is a 120 Hz screen.
- Measuring script: `tools/playtest/mac-profile.mjs` on branch `t3/profile-submarine-freezes`. Its worktree is still on the Mac.
- From here: only fixes from the owner's next play.

### Owner playtest 2, Dec 24 midday (live build): "smooth enough to send"

Pictures: `.cache/winter/owner-1224b/`. Liked: Titanic is "very interesting", the diving music, the look near Titanic. Work starts after the 13:30 budget reset; at most four worktrees at once; finish Dec 26.

- **W25 Light and shape** (Opus): "weird lighting on shallower dives and when the lights aren't on assets. Just feels wrong/fake". Dark grid-like smears on unlit ground and rock (`no-lamp-shading.png`). Suspects: depth occlusion in `src/shaders/underwater.ts`, baked `aCavity`, W23's curvature shading. Switch each off in turn to find the cause before fixing. Then believable daylight on unlit things. Cave overhang edges paper-thin (`thin-edges.png`): real thickness. Titanic's hull flat from afar.
- **W26 Entrances** (Opus): nothing appears or grows in view, at home, in the fall or in a dive. Animals swim or drift in from outside the picture or out of the dark; the home sub is already there and the camera pans to it (replaces the grow-in of `src/descent/hazeIn.ts`). The humpback (`home-whale.png`) reads as a dolphin with a dragonfly's fins: rebuild it.
- **W27 Ending** (small, director): (also teach `tour.mjs` and `touch-drive.mjs` the new popup, or every gate waits out its 300 s limit) at the last find `MissionRouter.showBanner('all')` surfaces at once. Instead a popup: Surface (U) or Keep exploring.
- **W28 Animals close up** (Opus; words by Neon, facts checked): see a scanned animal close and read more about it, after the scan and in the Journal.
- **W29 Safari and weak machines** (Opus, on the Mac muted, and here): Safari "noticeably more choppy". Owner's report: 28 hitches at the Blue Hole, a run of 54 to 68 ms frames at 8.3 to 9.3 s, then 639 and 210 ms; it guessed a 78 Hz screen on a 60 Hz one, so frame timing is jittery. Add the spread of frame times to the report. Weak laptop stand-in on this box: slowed CPU, Low quality, software drawing as a worst case; does the automatic quality choose well? This gives a bound, not a promise: no weak GPU here.

#### Time rules for W25 to W29 (owner, Dec 24: nothing over 5 minutes that can be shorter)

Measured from the logs of Dec 23 and 24, every item over 5 minutes:

| Item                                                    | Took               | Now                             |
| ------------------------------------------------------- | ------------------ | ------------------------------- |
| Whole unit suite, run by each helper                    | 10 to 20 min       | about 5 s (suite cut on Dec 23) |
| Gate, all 13 dives and touch                            | 15.5 min, then 7.0 | 4 min 10 s                      |
| Gate, 4 to 6 dives, 3 or 4 at once                      | 5 to 6 min         | about 3 min                     |
| Helpers' own dive captures and tours, one after another | 5 to 11 min        | rules below                     |

- The gate starts the longest dives first, six at once (7.4 of 12 threads at the peak), and skips the fall except at the Titanic, the Blue Hole and on touch. Changing the fall or the warm-up: `GATE_FALLS=all`.
- Per merge: the default gate plus the dives the change touches. All 13 once, for the release that closes this round. Merge packages that are ready together and gate them once.
- Helpers, put this in every brief: do not run the gate; run `npx vitest run`, typecheck and Prettier side by side. To look at something, one dive with `TOUR_SKIP_FALL=1`, or a `?moment=1` picture, never a full tour. Compare before and after in the same run, side by side. Any script ends within about a minute; several sites run through `xargs -P`, at most three at once per helper.
- Hold `/tmp/bathyline-gpu.lock` for one short run at a time and only for timings and gates; plain pictures do not need it. Never `sleep` in a loop for another job: run it in the background and be woken.
- On the Mac: check one browser first, then all three; two cold falls each, not four, unless the numbers disagree.

### State, Dec 24 afternoon: W25 to W29 published

- Gates: gate27 (all 13 with every fall, Titanic touch, five moments, home entrances, 0 errors), gate28 (Titanic, Blue Hole, Hudson, Monterey, Titanic touch, on the last fix). 1,295 units.
- W25: smears were the depth occlusion; daylight from above; solid grottos with matching collision; steel hulls. W26: everything enters from off camera (`tools/playtest/entrance-check.mjs`); new humpback and sea lion. W27: the last find asks. W28: animal card, close view, Journal's Animals page; 47 texts by Neon in `data/life/closeups.json`. W29: motion locked to the screen's rhythm (`src/util/frameClock.ts`), weak machine told from a slowed window (`src/util/heldBack.ts`), steady 30, honest Copy report.
- Mac, WebKit: step error 1.5 to 0.03 to 0.45 ms, turn wobble 14% to 0.2 to 4.5%; falls no slower, none over 50 ms; click to control 27 s Titanic, 14 to 15 s Blue Hole.
- Unproven: real Safari (its owner's eyes), a real weak GPU, macOS's own slowdown. Watch for: a single 133 ms frame seen in 2 of 6 Chromium dives on the Mac.
- Weak: Titanic's hull is almost black with lamps off; the whale shark takes about 25 s to show; first opening of the close view takes about 0.2 s; Monterey's avalanche and scenery swaps are not covered by the entrance check.
- Still on the Mac: the clean worktree on `t3/profile-submarine-freezes`.

### Owner playtest 3, Dec 24 evening: speed only from here

Owner: performance is slipping, testing takes far too long, compute is wanted elsewhere. Rules now, above all earlier ones:

- **Only changes that make the game faster for players**, or fix something broken. No new art, content or features unless the owner asks.
- **A release check never takes more than five minutes** (`gate.sh` stops itself at 290 s). No helpers, no long measuring runs, no Mac test rounds by default; the owner's Copy report is the measure.
- Cause of the slow Blue Hole (High chosen by hand, Firefox, median 32 ms): a hand-picked tier never lowered its resolution, and W29's half-rate pacing then locked it near 30. High also drew 1.8 million triangles, 4x edge smoothing and a 2048 shadow map on a double-density screen.
- Done: resolution scaling for every player; half rate only after every lower resolution was tried; High at ratio 1.75, Medium's seabed mesh, no multisampling, 1024 shadow map. `tools/playtest/cost.mjs` gives a tier's graphics cost in 20 s.
- Owner then asked for the three looks as well, MVP: at home the line stands still and the sub rises along it; the Blue Hole's cave roof is a ledge, not a row of giant tongues (`shelf` in `stalactites.ts`); the "sediment layer" is the real hydrogen sulfide cloud at 90 m, now named on screen when the sub reaches it.
