# Changelog

All notable changes to Bathyline are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). The project has no
version numbers yet, so entries are grouped under **Unreleased** by phase and
package.

**Rule: every cut or redesign is logged here**, under **Removed** or
**Changed**, with a one-line reason. That covers dropped features, removed
content, replaced systems and changed defaults. A package that cuts something
without an entry here is not done.

## [Unreleased]

### Fixed

- **S-verify-189-191-merges:** all phone acceptance tests now skip final screenshots after a timeout and limit other teardown captures to five seconds. Cut the two group-specific screenshot hooks in favor of one shared hook; the second group previously retained an unbounded capture. Extended the existing deadline regression to exercise inherited teardown in all five layout groups. Mission clock and photo/gallery review found no further confirmed defect.
- **S-bughunt-mission-clock:** late prop loading only reframes the open briefing, preserving live/paused dive poses, velocity and emergency ascents. Dive statistics reset at Begin so briefing previews cannot inflate maximum depth or distance. Cut the cached starting pose/choice and proximity-based live-dive reset; two failing-first regressions and lifecycle counts across all 13 sites cover the changes.
- **S-bughunt-photo-mode:** empty photo galleries describe the Capture action without keyboard keys, including on touch screens. A refused thumbnail canvas context now uses the existing capture-error message and permits a later retry. Cut: the hard-coded P/Enter gallery instructions; reuse the existing canvas error boundary, with no new state or UI.
- **S-verify-save-touch-merges:** historical route stars survive missing, retired or invalid current missions; transient content failures retain frozen retry evidence. Cut: the valid-current-mission prerequisite for historical checklist credit. Save formats stay unchanged. Verified merged touch cancellation, photo-device hints and final tap travel with additional capability tests.
- **S-bughunt-settings-quality:** apply reduced motion to waypoints once at boot through the existing Settings path, combining saved and system preferences. Cut the earlier saved-only application. Two audit passes also checked pending Low/Medium/High/Auto edits, reload persistence and audio mute; no further defect confirmed.

- **S-bughunt-debrief:** repeated Dive again activation now emits one restart and reload; retained replay actions cannot restart a disposed mission. Reuse the existing mission state to guard replay, with no new UI or lifecycle machinery.

### Changed

- **W29 Safari and weak machines:** motion follows the screen's own beat instead of raw frame timestamps, which Safari reports up to a third of a frame off (`util/frameClock.ts`). A machine that cannot hold 44 fps at its lowest resolution draws an even half rate instead of an uneven one (`util/framePace.ts`). Automatic quality: Intel UHD and small laptop chips start lower; a stall no longer lowers the resolution; far over budget it takes two steps at once; a screen with one pixel per CSS pixel may go to 0.75; a tier that was too slow is remembered for three days and the next page starts one lower; slow frames in a page held back from outside (a covered window, a battery saver) change nothing: a few refreshes left out show whose fault they are (`util/heldBack.ts`). Cut: antialiasing of the Low picture on computers (kept on phones), which cost more than the whole picture without it in software drawing. "Copy report" adds the spread of frame times, the resolution over time and the machine.
- **U-fresh-eyes-fixes:** text cuts. Debrief: removed the "Stars: 1 for the primary objectives, 2 for all, 3 with a photo or species scan." paragraph (the Next line already names what earns the next star) and the "0 scans" count when nothing is scanned (the highlight line says so). The dive HUD (sonar, readouts, Journal bar) now hides while a debrief is open, so the landscape card no longer covers the minimap. Short landscape Home hides the game-mode heading and one-line mode explanation so Settings and Controls fit without scrolling. Journal data credits drop the " · " separators (flex gap instead) and read at 13 px minimum.

- Coral mounds (Blake Plateau, Hudson Canyon) now grade into the seabed: the rim sinks gradually below the ground and the pale framework fades to seabed sediment near the base, so the mound no longer reads as a disc sitting on the floor.

- Lost City: the seabed near the chimney field takes a carbonate-pale, cooler talus tint (per-site `paleTalus` terrain data) so the opening slope reads pale rather than flat mud-green.

- **S-bughunt-gallery-share:** photo capture reports the actual retained count after quota eviction instead of always saying 24. Cut the duplicate successful-capture branch; shutter, sound and status use one path. JPEG/ZIP exports, deletion and storage limits passed two audit rounds without another confirmed defect.
- **V-axial-floor-readability:** Axial's seabed no longer drops to near-black outside the sub light. The vent glow lights now reach 55 m (was 28 m), run at twice the intensity, and a small ambient fill lifts the basalt; its base colour is slightly lighter. New optional biome field `flow` (terrain shader, PBR tiers only) adds overlapping pillow lobes, dark creases, ropey wrinkles and a glossier skin near the camera; Low keeps the plain material. Only Axial sets it.

- **S-bughunt-pause-resume-reload:** a reload with `skipBriefing=1` waits for content and the starting pose before starting the mission clock or allowing piloting. Cut the separate early-start path; reuse Begin, retaining the live default start setting while content loads. Pause, visibility, input cancellation and saved Journal boundaries were audited in two rounds.
- **S-bughunt-journal-ui:** the Journal front page recognizes a first wildlife, secret or sample scan as earned progress. Cut: the misleading first-scan hint after these discoveries and the zero POI chip. Tags, spoiler filtering and saved discoveries keep their existing behavior.

- **S-bughunt-save-migration:** preserve historical dive stars through renamed or removed objective IDs, and prevent unfinished old routes from receiving completion credit. Historical routes now match saved Journal POI keys directly. Cut: the intersection with current objective IDs; save formats and gameplay settings stay unchanged.

- **S-bughunt-audio-lifecycle:** two audit passes found no new audio defect. Extended the existing audio mocks to check overlapping stinger cleanup and zero-volume/mute edits during a pending first-gesture resume followed by hide/show. No runtime changes or cuts.
- **S-bughunt-site-data:** audit all 13 playable sites for objective reachability, Journal/species references and duplicate ids. The Monterey MARS scan marker now explicitly follows the seabed instead of relying on runtime clamping of its rounded depth. Extend the existing real-geometry scan test to all 49 objectives, including optional surveys; add raw-data integrity and three-tier terrain checks. No gameplay or UI cuts.
- **R-ci-speed:** rebalance the existing 38 single-worker browser shards using 985 case timings from two complete green hosted runs; cut 84 retired timing records. All 1,068 CI cases remain selected exactly once. Queue replay projects about 3 minutes saved; the hosted under-30-minute target remains unverified.
- **S-verify-side-find-guidance:** verified live objective resolution before selection, fixed-POI lock retention, incidental handoff, and side-find classification after an objective clears or is already scanned. No runtime defect confirmed. Cut: consolidated the separate wildlife takeover unit test into shared fixed/wildlife/curiosity coverage; no gameplay or UI cuts.
- **V-golden-capture-complete:** golden runs verify every planned image and end with an explicit `INCOMPLETE` error naming missing captures. Cut: separately supplied hero/mission manifest lists, manifest mode-based frame-count inference and the failure-array-only success decision; the manifest now reads the runner's explicit frame plan and controls its exit status. Mission-spawn metadata stays `mission`; a recorded output failure is reported once and cannot hide other missing frames. Partial evidence is retained. Tests/tools only; no art changes.

- **R-ci-triage:** tutorial specs follow the running step instead of predicting depth coaching, Journal entry checks wait for catalogue publication instead of retrying clicks, and approach checks use the scan envelope instead of a fixed travel floor. Cut: the duplicate tutorial decision model and fixed frame-pumping loop. Coverage, safety assertions and hosted retries remain unchanged.
- **T-verify-first-sixty:** consolidated the Titanic-only journey and idle all-site opening checks into one 13-site, three-viewport guidance/scan/debrief capability. Cut the CI-only 30-second shortcut; the idle tutorial regression stays in the existing large-scale phone HUD check, and every case now requires a full game minute and follows the real guidance through a first scan. No game, visual or art changes.

- **Owner phone test 2026-11-08:**
  - **Scans are 40% shorter.** The data (POI `scan_seconds`, the 4 s default, life, secrets, samples) was cut rather than adding a multiplier.
  - **Depth coaching is skipped within 30 m** (was 15 m). Mission openings start 22 m above the first target to stay clear of the 20 m seabed warning, so the step always showed and taught nothing.
  - **Auto graphics no longer stays blurry.** Dynamic resolution can climb back at a vsync-capped 60 fps (headroom 0.7 to 0.95 of budget), and its floor is 1x instead of 0.5x (1/6 resolution on a 3x phone).
  - Removed: the phone-landscape camera's 14% left shift. The owner expects the sub centred; the HUD centring follows in U-phone-landscape-hud.

- **U-journal-open-current:** a cold dive Journal publishes the current site's ready entries while other sites continue loading, keeps that site's breadcrumb during the wait, and delays the loading message by 200 ms. Cut: the full-catalogue barrier and promise-based focus repair; entry resolution now follows the active view as its data arrives. No new guidance, settings or layout rules.

- **V-bluehole-gallery-2:** the Blue Hole stalactite gallery (west) is larger (dimensions 70x22x18 to 92x22x20 m and scan radius 36 to 46 m, per-site data), so it fills about 26% of the mission opening frame (was about 18%); its sediment apron gains faint current ripples and fine silt grain. The free-dive hero view of the same prop is larger and framed the same way. Mission range, depth and scan reach are unchanged. Nothing removed.

- **U-seabed-latch-hides-scan:** the latched SEABED CLOSE warning now yields the guidance slot to a scan prompt or result card whenever a target is in range or a scan is under way (it returns only for imminent contact), so "Hold SCAN" is no longer hidden for minutes; the hold hysteresis is unchanged.

- **U-scan-fish-vs-objective:** a completed scan of a non-objective contact while an objective is still pending shows a "Side find" card whose detail line keeps the objective direction cue, including "Hold SCAN" when the objective becomes ready. Eligible objectives keep priority over nearby wildlife and take over incidental scans mid-hold. Cut: duplicate cached objective identity and the nested candidate-ranking conditional; selection and lock retention read the same resolved objective. Same guidance card, no new element.
- **V-bluehole-pitchup:** Blue Hole free-dive opening now sits 50 m (was 58 m) from the gallery with the chase camera lowered and swung to the side (data only: freeDive chaseOffsetY 10 to -45, chaseOffsetX -30, chaseRadius 60), so the camera looks up at the hood and its stalactites instead of across open water. Nothing removed; no code change, and no hull-safe relaxation was needed (the 110 m route floor belongs to the mission opening, which is unchanged).
- **V-blake-endurance-tint:** Blake Plateau and Endurance each gain one foreground prop on the opening approach (data only: a low coral-mound-f ahead-left of the Blake spawn; fallen-spars, a second endurance-rigging scatter, ahead-right of the Endurance spawn). Nothing removed; no code change.
- **V-kama-plume-scale:** Kama'ehuakanaloa vent plume is about a third as wide, shorter and translucent (data overrides only: spread, sprite sizes, opacity 0.55 to 0.14, rise 38 m, 7000 particles), and the warm glow pool at the vent base is larger (hazeGlow 0.8, size 16 m). Nothing removed.
- **V-lostcity-tower-top:** Lost City carbonate lit radiance now rolls off through a highlight shoulder (ceiling 0.55) instead of clipping, so the Poseidon tower top and face show streaked carbonate texture; hero-frame peak (max channel) 216 to 184 on the tower top. Nothing removed.
- **U-sonar-labels:** sonar depth labels are checked by their box: a label that would touch or overlap one already drawn is cut (the later one in draw order). Cut: overlapping labels such as "120 m / 80 m" at the 1000 m range. Reason: the labels ran into each other on Blue Hole.
- **U-journal-first-visit:** the Journal lists only entries the player has earned. Cut: locked/empty rows, empty group headings, "N more to find" and "species not yet identified" notes, zero-progress chips and the "No scans logged" tag; a site or the front page with nothing earned shows one line ("Scan something on a dive to add it here."). Reason: a first-time player saw ~55 empty entries. "Show spoilers" still lists everything.
- **U-pick-site-clean:** the pick-site list shows stars and "N/M logged" only on sites where something has been earned (was empty stars and "0/N logged" on every row, plus a fixed "Journal · 0 logged" placeholder); before the first dive the opening site is listed first and tagged "Recommended first dive", and its globe pin (or the cluster holding it) shows its name. Removed: the empty-star rows and the zero-progress text.
- **U-home-one-primary:** Home shows one primary action ("Dive: <site>"); the Daily dive row drops its mint border and title and uses the same quiet style as the other menu buttons. Nothing removed.
- **U-touch-left-stick:** touch tutorial and How to play say what to do ("Drag to move and turn", tile "Steer") instead of "Left stick"; desktop and gamepad wording unchanged.
- **V-kama-slope-light:** Kama'ehuakanaloa vent glow is stronger and reaches further (7000 cd, 150 m) and the site ambient is lifted (18 to 26), so the plume base is warmly lit and the far slope is lighter. Site data only.
- Blue Hole mission opening (data only): opens 125 m from the gallery (was 150 m) at 44 m depth (was 24 m) with a lower chase arm (offset Y -50, was -30), so the hood lip and stalactites sit at eye level instead of a small roof seen from above. Ranges of 110 m or less have no hull-safe pose under the hood at any depth.

- **V-kama-subject:** Kama'ehuakanaloa slope tint is calmer (mottle 0.3 to 0.1, patch 0.2 to 0.08, stain 0.12 to 0.06) and the Hiolo North pillow heap moved from about 95 m east to the chimney's east flank so it reads as the vent's lava apron. Site data only; nothing cut.
- **V-hunga-wall-rise:** the caldera tuff wall is larger ([150,24,80] m, was [90,30,45]) and the opening now looks at its lit face (site opening bearing 0 to 75, free-dive range 75 to 65, Low detail pose rescaled); the rim objective is renamed "Volcanic rim slope" (dropped the "(pre-2022 survey)" suffix so the card stays on one line). Site data only; the wall is still tagged a game addition.
- **V-hunga-bed-read:** the Hunga Tonga tuff wall reads as a bedded wall: eight coarser beds (was 15) on a larger texture scale (14 m tiles, was 11 by 6), and the deep water column at that site is a little lighter so the crest line stands against faintly lit water instead of black. Tuff preset values and site atmosphere data only.
- **V-blake-mound:** the Blake Plateau opening now shows a field of five smaller coral mounds around the hero mound instead of a lone mound. Site data only; nothing cut.
- **V-kama-opening:** Kamaʻehuakanaloa now uses the vent environment preset (smoke, shimmer, haze) instead of seamount, and its mission opening is angled so the Hiolo North vent stack is visible beside the sub. Site data only.
- **V-monterey-flatten:** Monterey Canyon seabed is darker and more textured through its biome data only: sand colours drop about 20 percent, contrast 0.55 to 0.8, detail 0.5 to 0.85, stain 0.08 to 0.18, so the lower-right floor reads closer to the wall instead of a pale flat slab. Opening scene brightness is unchanged in practice (readable check passes).

- **V-opening-dark:** Titanic and Bismarck openings are lit through site data only (existing site ambient floor and hemisphere fill, no new code): Titanic gains an ambient floor of 6 on every tier and its fill goes 2 to 6; Bismarck lifts its ambient floor 6 to 18 in the cool tint other lifted sites use. The bow and main hull now read in the first frame and the readable ratio no longer flags (Titanic 0.120 to 0.133, Bismarck 0.099 to 0.154).
- Controls help keeps Close visible while its reference content scrolls, including phone landscape.

- Mission openings use the objective card for target name and range. Remove the mission panel’s navigation/hint text and floating waypoint labels; keep the checklist, progress, world diamonds and offscreen arrows (S-hud-opening-dedupe).

- Hunga rim apron is longer and lighter so it blends into the slope; Hiolo North gains a small smoker-cluster vent stack and its pillow heap is smaller (opening framing unchanged).

- Challenger Deep seabed keeps broad silt tone swaths in the mid-ground and a faint pale crest where the far rise meets the dark water, so the horizon grades softly instead of fading to flat olive (baked vertex tint only; no new draw calls).

- Home globe is brighter: deeper ocean reads clearly blue, land is lifted, and mission pins carry a pale ring so they read at a glance on phones (P2-globe-bright).

- **V-eight-sites-lit (b):** Blake Plateau and Hunga Tonga fade their distant seabed into the water (per-biome `horizonFadeM`, no hard edge) and lift the site ambient (6 to 11 and 9) so the opening bed is readable on every tier; Blake's carbonate-rubble bed is lighter.
- **V-eight-sites-lit (c):** Axial Seamount and Hudson Canyon open nearer their subject (mission range 180/160 to 110 m (Hudson 112), still outside scan range), with site ambient lifted to 14 and 15 in a cool blue-grey on every tier and a soft per-biome horizon fade, so the vent field and coral ledge read lit and larger in the first frame.

- **P2-copy:** home primary reads "Dive: <site>" (the site the Dive button will start); the scan confirmation reads "New Journal entry"; Graphics "Auto" names its resolved tier, e.g. "Auto (high on this device)".

- **P2-events-anchored:** replace random event timers and camera-relative spawns with named optional contacts at authored spots across the six event sites. Arrivals play the existing effects; remaining inside does not replay them. No event kind is cut pending Claude’s Low-tier visual review.

- **V-endurance:** the Endurance opening is reframed so the wreck is the subject: the chase camera is closer and offset sideways so the hull fills about 37% of the frame (was about 33%) and the sub sits to one side above it, and the deep-water ground fill is brighter so the lower hull side reads. Portrait uses a matching offset.

### Removed

- Titanic: the evenly scattered `debris-bow` cluster is removed and the instanced bow rail run is replaced by a solid rail in the hull mesh; the single debris trail now carries the plates. Reason: the bow opening read as a brown box with plates sprinkled around it (V-titanic-bow-form).

- **S-dead-code-audit:** remove six uncalled methods/getters, including the Globe mission-access lock callback and branches, and 22 unused export modifiers. Keep save migrations, guidance, settings resolution and rendering unchanged.

- **S-dead third sweep:** remove unused export modifiers and two basic tests covered by the uncarved-site and nearest-contact tables; live code and regression assertions remain.
- **S-dead second sweep:** remove 25 unused UI exports (private options, helper types and local constants/functions); their local implementations and consumed exports remain.
- **S-dead second sweep:** delete guidance's unread `fadeMs` tuning field and the unproduced `.mission-badge.is-available` selector; guidance timing and live mission badges are unchanged.

- **S-dead sweep:** delete the uncalled wreck `plate` wrapper and its exclusive `strut` import; no builder uses it.
- **S-dead sweep:** remove unused settings, Journal compatibility, vehicle, life-model, geology and wreck re-exports; their live declarations and direct consumers remain.

- **S-dead:** delete the unimported audio barrel and obsolete sonar-marker/home-caveat CSS; direct audio imports, waypoint palettes and the home caption remain live.

- Debrief removes the unused normal-dive subtitle and its duplicate tally/time formatter. Its existing objective metric now counts and labels primary objectives; optional targets no longer make a completed mission read as unfinished.

- **S-dead:** remove the unused `AssetKind` type and `DECODER_PATHS` compatibility constant/export; neither has a named consumer in source, tests, tools or data. Asset loading and decoder assets are unchanged.

- **S-dead:** remove the unused `FrameHook` and `ProceduralBuilderMap` type aliases, the map's documentation and its exclusive `ProceduralPropKind` import; no source, test, tool or data consumer uses either alias.
- **S-dead helper visibility:** remove the unused `vehicleSolids` and `SyntheticTileOptions` exports; their live local implementations and all consumed helper exports remain.

- **S-dead config/export sweep:** remove the unused `WaterConfig` fields `fogDensityShallow`, `fogDensityDeep`, `fogDeepAt`, `deepColor` and top-level `ambientIntensity`; the atmosphere reads depth bands instead.
- **S-dead config/export sweep:** remove the unconsumed `DRACO_DECODER_PATH` alias and its import from `PropLoader`; decoder setup already belongs to the asset service.
- **S-dead config/export sweep:** delete the uncalled vehicle-kit `roundEnd`, `flipWinding`, `smooth` and scarp `interp` functions; no source, test or tool imports or calls them.
- **S-dead config/export sweep:** delete the unproduced `.briefing-more`, `.briefing-more-field`, `.briefing-more-toggle`, `.briefing-start`, `.briefing-start-label`, `.briefing-start-segments` and `.settings-body` selectors; the current briefing and settings emit other classes. Live start-option and mode controls keep their styles.

- **S-dead:** delete unused terrain fidelity terrace displacement, its config field and its dedicated tests. No shipped site enabled it; terrain geometry and contact behavior are unchanged.

- **P2-copy:** the Settings Controls (key bindings) button and pane are hidden on touch devices. Reason: touch has no rebindable keys, so the entry only led to a dead end.

- **P2-boost-cut:** remove boost from touch, Shift and gamepad RT, including its reserve/recovery logic, thrust multiplier, power surcharge and tuning. Reason: the owner phone test found no useful perceived effect; fewer controls simplify piloting. X remains camera reset.

- **V-endurance-frame (cut 2026-10-16):** the extra Endurance mission-spawn framing pass is dropped. The current opening already shows the sub and the wreck, and the attempted reframe made the sub dominate. The attempt is kept as git tag `parked/V-endurance-aim`.

- **2140 / S-tests:** remove shared-source hashes from the Beebe isolation tests, a duplicate zero-cell-spacing case, an obsolete wall-enlargement cost comparison, and redundant cache-object identity assertions. Placement, collision, spawn, metadata rejection, cache isolation and current performance coverage remain. The ranked audit and individual cuts are in `plan/progress/2140-S-verify-11.md`.

- **S-tiers (graphics):** the Ultra graphics tier is cut; Low, Medium, High and Auto remain. Reason: at the hero-site golden poses Ultra differed from High only by slightly denser seabed scatter and wall life and a richer rusticle and plume budget, for 28 to 65 percent more triangles (software-GL High 0.98 to 1.13 M, Ultra 1.33 to 1.62 M) and a 3x pixel-ratio cap that costs fill rate and does nothing at 1x or 2x. None of it was folded into High, so High and Low and Medium render as before. A saved `ultra` setting migrates to `high`; `?tier=ultra` is ignored like any unknown value. Settings, config, tests, docs and tooling no longer mention it.

### Fixed

- **S-bughunt-touch-input (181):** rotation cancels captured globe drags, a camera drag's final release movement cannot count as a double-tap, and an open photo viewfinder removes keyboard hints when input switches to touch. Reuses existing gesture cancellation and photo labels; no visual/layout changes or gameplay cuts.

- **S-bughunt:** preserve photos after non-quota write errors; scope photo cleanup to each system and release pending ZIP URLs/timers at Journal teardown. Clear held flight input when editable controls gain focus, order migrated discoveries by timestamp instant, and discard paused/hidden physics backlog and dive-clock catch-up on resume. Save keys and schemas are unchanged.

### Changed

- **V-kama-subject:** Kama'ehuakanaloa slope tint is calmer (mottle 0.3 to 0.1, patch 0.2 to 0.08, stain 0.12 to 0.06) and the Hiolo North pillow heap moved from about 95 m east to the chimney's east flank so it reads as the vent's lava apron. Site data only; nothing cut.
- **V-headlight:** damp terrain texture roughness toward 0.9 to remove the repeating speckle under the lamps. Low keeps its existing non-PBR branch; no shader resources or geometry are added.
- **V-titanic close view:** shared wreck steel adds texture-space plate tones and rust stains on Titanic, Bismarck and their steel scatter. Existing textures, lighting and tier budgets remain; the layer adds fragment arithmetic on all tiers.
- **V-eight-sites approaches:** Bismarck's mission approach shortens from 240 to 150 m, Hudson's from 240 to 160 m, and Hunga's and Blake's from 260 to 160 m so the first subject is nearer at spawn. The scan-radius cap follows the existing table rule and preserves at least 60 m of transit with Extended sensors.
- **V-sub-scale:** enlarge Challenger's lander from 9×9×12 to 26×26×34 m and Beebe's hero stack from 26×20×12 to 31×24×16 m in authored prop data to improve opening subject scale. Camera experiments were reverted. Beebe's Low flat-ground prop census increases from 19,926 to 20,758 triangles with the same 13 draws.
- **R-ci-time:** refresh hosted timing weights and increase CI from 30 to 38 shards; animal-guidance expiry checks stop rendering once the hint disappears and still enforce the original 15-second simulated budget. Root browser shards keep one worker, zero retries and the existing deadlines. The next hosted run must establish wall-time improvement.
- **S-verify tooling:** archived geometry diagnostics now default to Low/Medium/High and reject removed or invalid tiers before scene setup.
- **2140 / S-tests:** remove screenshot/readiness sleeps from mission and pre-dive tests; observe rendered frames for negative menu/title checks, retaining the title checks' minimum observation periods.

- **S-tests step 3:** fold five narrow e2e entries into terrain, sonar and Journal capability tables; share each wall site’s five-view boot and make review-only images optional, preserving every assertion and enabling the catalog collision guards in ordinary runs. Nightly review reuses the golden build and archives the evidence.

- **S-hud-desktop-text:** the desktop dive start stops repeating one instruction four times. Removed from the desktop HUD: the objectives hint line's approach copy ("Head to X, N m ahead."), so the approach hint is the mission's own hint; the hint line now shows only while the guidance card is empty, so no instruction shows twice. The waypoint label drops its target name on desktop (the objectives nav line names it) and keeps range, depth and the direction arrow. The nav line drops RNG (the label carries the same slant range). Reason: the same instruction showed in the guidance card, the hint line, the nav line and the label. Phones are unchanged.
- **S-briefing-advanced:** Advanced check boxes are text-sized (16 px) on their label line instead of 44 px squares. Phone Home keeps Journal and Settings on screen at 390x844 and 844x390: the hero band is shorter (112 to 150 px), panel padding and gaps are 12 px, and on sideways phones the Advanced toggle sits beside the mode segments. No capability cut.
- **S-picker:** on narrow screens the Home site picker keeps the globe full size and the site list becomes a swipe-up sheet over it (one list component, unchanged), replacing the globe-above-list stack; the rule that hid the globe on very short screens is gone. Desktop and sideways phones are unchanged. No capability cut.
- **S-hud:** the dive HUD is three regions in one grid (top info: sonar, objectives, readouts; guidance; controls: Pause, Journal, Reset camera and the touch dock) instead of per-element screen offsets. Pause and Journal now share one bar, and on landscape phones the guidance card sits in the same column beneath it, a full region gap apart rather than 4 px. The Journal and Reset camera buttons share that bar at the bottom right on desktop. The expanded sonar map is a centred sheet that avoids the bar and touch buttons rather than a 1.8x zoom. Phones use one compact readout style in both orientations.
- **S-verify:** fresh discovery and sighting captions get three seconds ahead of idle ready contacts; active scans and warnings retain priority. Journal, paused/covered play, debrief and dive restart discard old guidance from every source. The existing Journal picker now includes earned lamp trims, and touch scan rewards say “OPEN JOURNAL” beside the direct Journal button. Legacy-runtime save fixtures verify archived balances, purchases, ratings, finds, Daily records and cosmetic selections across schema v2 reloads. No capability cut.
- **V-eight-sites tooling:** mission golden captures use the real mission opening and +10 seconds of play across desktop and both phone orientations, replacing mission mode's synthetic approach/detail poses. Free-dive captures retain those poses and their defaults. Served-build SHA, dirty flag and Vite build mode accompany each capture. Reason: reviewers could not identify the captured build or verify mission spawns and phone layouts. No game capability is cut.
- **1710 S-tests step 2:** consolidate 29 HUD/touch, opening-framing and Journal/debrief entry specs into three capability specs. Hero HUD phases and overlapping Journal journeys share setup; preserve regression guards, state/layout matrices and default repetitions. Home loads use the shared readiness helper; migrate CI timing keys conservatively. No player capability is cut.

- **S-guidance:** one prioritised guidance slot (urgent warning, scan progress, discovery, tutorial step or hint, standing objective) replaces the tutorial card, hint chip, explore notice, discovery toast, NEW ENTRY card, objective chip, HUD warning banner, hull-failure strip, `hud-objective`/`hud-prompt` lines and the waypoint objective hint. Reason: phones showed up to four guidance surfaces at once. Phones no longer show the mission-title strip or objectives list (only the completion banner). The tutorial has one Skip per step (no Skip tutorial). The "+RP" toast and the hint Dismiss button are gone. The hull gauge shows only from 80% of the hull rating (hides below 75%); the static rating is gone. The waypoint label drops the target name while the slot already shows it. Tutorial steps and one-shot hints outrank the standing objective line (a deliberate reorder of the brief's list, so hints are not hidden all dive); battery and pressure tips count as warnings.
- **S-rewards capability cut:** remove equipment purchases, RP earnings, RP-gated hulls, the Upgrades screen and its Home/pause entries. Every pilot carries the former complete kit; hull class follows dive depth in all modes (Class A at Blue Hole). Reason: exploration rewards should change appearance, not equipment or site access.
- **S-rewards:** one cosmetic picker on the existing Journal front page replaces the workshop. Paints, decals and photo frames unlock from unique discoveries; samples and secrets present together as Journal Finds, preserving `sample:`/`secret:` keys. Events retain Journal/debrief sightings but lose RP checklists. Stars and Daily streaks remain dive records rather than new cosmetic gates. Progress v2 grants cosmetics for past RP, including spent purchases, and retains previously earned paints/lamp trims, ratings, finds and photos. Colours and decal text are data; Claude's appearance review is pending.

- **S-tests hosted CI:** pixel captures, the Blue Hole golden/material bisect, continuous High-tier approach checks and 600-frame wildlife checks run in nightly render diagnostics with their existing guards. Push CI retains caption/layout, sighting/persistence, mission-opening, clearance, wildlife-count, Journal and Low/Medium scan-flow assertions. Reason: hosted software GL exhausts transient captions and render budgets; no gameplay capability is cut. Restore immediate keyboard focus in the globe cluster chooser.
- **S-verify:** mission scan priority is selected before the beam locks each frame. A held scan immediately after objectives load now selects an eligible primary objective instead of sticking to a nearer optional contact. Beam and waypoint guidance share the same priority rule.
- **S-boot:** initial Home starts the title and shared menus without fetching the default dive tile or starting dive simulation systems. Selecting a site keeps the existing navigation and briefing behavior; the briefing surface shows loading until the first dive frame. Journal, Settings, Daily, Upgrades and offline installation remain available. No player capability is cut.
- **S-resolve:** boot and live mode changes, upgrades and Daily modifiers now share a pure effective-settings resolver. Settings migrate to v3 while preserving unknown fields and keeping legacy saves intact.
- **S-resolve capability cuts:** Custom's ten selects become four switches (battery/oxygen, currents, waypoints, start at surface). Speed includes descent; the standard tier, separate descent/light/sensor choices, sonar-marker toggle, simulation-speed preferences and Gentle/Exaggerated current choices are removed to reduce overlapping settings. Custom inherits its previous preset; sonar markers stay on, T/D-pad Up stay, Daily Strong currents stays, and Class A stays at Blue Hole.

- Endurance close view no longer overexposed: site lamps 2x to 0.7x, fill 3x to 1.5x, hemisphere 3 to 2 (wood grain and sand relief return at 15 m), and the shared pale anemone and squat-lobster albedo is toned down so they stop clipping to white. The opening camera is unchanged: the existing opening gates (whole sub in frame, 8 px gap to the wreck, whole wreck clear of the sub) cap the hull near 380 px.

- **V-beebe trunk and golden pose:** the Beebe hero trunk gets vertical mineral streaks (ochre runs, soot gaps), a soot-black orifice rim and a slightly stronger self-lit tint, with identical triangle and draw counts. The golden approach for Beebe now stands 44 m out, aimed at the upper trunk (`tools/beebe-poses.json`), so the whole chimney and its smoke show and the scan card no longer covers the top. Reason: the old pose cut the trunk off and the card sat on it. Details: `plan/progress/V-beebe.md`.

- **S-flow (calmer first minutes; simplification review items 3, 5–8):**
  - Home: one primary **Dive** button (first run opens the Titanic briefing, afterwards it continues the last mission). The disabled first-run Continue is removed; Dive sites and Free dive stay as the secondary way to choose a site. Reason: two clicks to the first dive.
  - Pause menu: **Mission select** is removed (Quit to home reaches the same site list); How to play / Controls and Data credits stay. Reason: one site picker, fewer duplicate entries.
  - Mission complete: the existing banner now shows the stars earned so far, and Keep exploring is the filled primary action. Completion still never ends the dive.
  - Settings: the **Control tips** setting and the desktop control-tip footer (`.hud-control-tips`, its 12-second fade, the three-dive learning record `subexplorer.controlsLearned.v1` and `ControlsCard.compactTips`) are removed. How to play / Controls in Pause is the help. Saved `controlTips` is dropped on load and the settings file is rewritten once. Hull-warning style and the SFX slider are kept.
  - Completion banner: on a phone in landscape it moves into the free centre lane (it sat under the Sonar/Lights/Boost buttons, covering Surface and debrief); the scan and tutorial cards step aside while it is up.
  - HUD: the seabed status text row (nominal / seabed proximity / pressure high) is removed; the warning banner and hull gauge still report the same conditions. The Reset camera button is kept for now.
  - Briefing: the start-position choice moved into the collapsed **Advanced** disclosure.
  - Tutorial: five steps become three (move, rise/sink, completed scan). The Headlights and Photo/Journal steps are removed (the existing contextual hints cover lights and photo). The scan step still completes only on `scan:complete`, including a scan finished earlier. The tutorial card is hidden only while an actionable scan card (target in range, scanning, result) is visible; dim navigation cards leave it up. The finish toast says "How to play" on touch.
- **1440 scan bug hunt:** eligible mission objectives keep the scan beam ahead of nearer samples. Switching contacts while holding Scan now starts and names the new contact and reports the correct interruption reason. Added strict input, tutorial lifecycle, Journal rescan and leftover-contact regressions.

- **1530 S-tests step 4:** CI builds each deployment base once and shares immutable, SHA/lockfile/Node/base-validated artifacts across all 30 shards and the project-base browser check; `npm run ci` delegates to the canonical full gate runner. Reason: remove 30 redundant hosted builds and prevent gate-order drift while retaining every assertion and shard.
- **V-bluehole Blue Hole sediment terraces:** gallery aprons use smooth sampled normals, softer risers, 3x the triangles on Medium and above, varied bed roughness, silt darkening at riser feet and per-pixel bed shading (dark riser, lit lip) so terraces read as stacked sediment on every tier, Low included at its exact triangle and draw budget. Reason: the golden approach read as flat polygon steps. The apron collision gap stays a separate item. Details: `plan/progress/1410-f-bluehole-bowl-facets.md`.
- **1402 S-bugs:** remove the unreachable player sonar ping/echo and residual globe action while preserving active saved bindings and the quiet natural-event sensor cue; add gamepad Journal (D-pad left), reset camera (D-pad down), and photo capture (left bumper), with Controls guide documentation. New players use `auto` graphics detection so weaker devices start on Low; saved fixed tiers remain unchanged. Reason: simplification review §6c input gaps and the default/comment mismatch.

- **S-hygiene (tooling):** gate runs write builds, Playwright results and logs under `.cache/runs/<id>/` (`.cache/gates/<gate>.log` links to the latest run). `tools/clean-artifacts.sh` lists stale `dist-*`, `test-results-*` and run directories (dry run by default; skips live `PW_OUTDIR`s). Reason: the repo root had accumulated about 3 GB of stale output. One-off shot scripts, `codex-available.sh` and `playwright.bughunt-880.config.ts` moved to `tools/archive/`; seven superseded plan files and the progress images moved to `plan/archive/`. Docs now state 30 e2e shards.
- **1392 narrow landscape follow-up:** restore Scan to the two right action columns so discovery rewards clear it, and place the small-phone tutorial in the centre lane below wrapped scan guidance and beside telemetry/actions. Reason: the 667×375 reward sweep exposed collisions beyond the Boost column.

- **1392 landscape clearance:** the phone tutorial strip ends 8px before the right Boost column, using the same capped edge margin as the touch controls. Reason: the full regression found the strip covering Boost on 844×390 and 667×375 phones; portrait placement stays intact.

- **1392 touch controls:** mobile Boost is now a lit tap toggle beside the right rise/sink slider in portrait and above it in landscape/tablet; it clears on depletion, pause, menus, page hiding and dive end. Scan, Lights, Sonar and Photo keep a separate action cluster. A HUD JOURNAL button opens the existing Journal action beside Pause on touch and in the compact desktop footer, with the J keyboard label; the pause entry remains. Reason: owner phone feedback items 7–8, fewer fingers for Boost and direct access to Journal.
- **1391 second gate follow-up:** Lost City mission approaches prefer the terrace over the deep valley so nearby seabed remains readable with lamps off at the unchanged 220 m range. Added all-tier lighting and camera regressions; repaired the phone HUD helper's saved-settings lookup and restored desktop live-tip preference/remapping checks.

- **1391 gate follow-up:** the phone tutorial keeps navigation and scan instructions compact, and narrow landscape reserves its centre column instead of covering telemetry. Mission specs now assert the authored approach and global reset camera; free-dive framing, light, clearance and input assertions remain intact. Touch journey specs follow the picture guide and Journal sheet, including settled async contents before hit-testing.

- **1391-f-first-dive-flow:** missions now open on safe, target-facing approaches 180–260 m from the first primary (Titanic 220 m), with navigation copy and mission scan radii that leave a transit even with Extended sensors. Realistic near-site starts use the same approaches; free-dive beauty frames and surface poses are preserved. The five-step tutorial advances its scan step only on completion, shows held scan progress, and keeps touch hints free of key names.
- **1393 f-events-reform:** plume, downslope silt and crossing-whale events start ahead within 30–70 m and the active camera view, or defer when terrain/framing prevents a visible placement. Soft billows and a larger readable whale shape retain one particle draw, one merged mesh and the existing tier particle counts; captions explain the cause, prompt an approach outside 45 m and confirm sourced Journal sightings. Events last 18 seconds and retain idempotent 5 RP rewards without a star bonus. Caption placement avoids the projected event, HUD and thumb controls, with a three-second logged confirmation and a search beside the subject when the centre column is occupied; banking reveals the whale’s fins and flukes without adding geometry. Gate specs follow the accepted phone Journal/How to play controls and Lost City opening camera, retaining exact tap-target and geometry checks.
- **f-text-diet (owner phone playtest: too much text):**
  - Briefing: FACTS and HAZARDS left the main card and now sit once each inside one collapsed "About this site" disclosure (with the summary). The CONTROLS section and the "View controls" button are removed, the hull-rating hazard ("Class B hull ... Stay above the rating") is dropped because the HULL meta row says it, "OR PRESS ENTER" is hidden on touch, and the mode descriptions are shortened to one line. Reason: the card was a wall of text on a phone; Begin and every objective now fit without scrolling at 390x844. `SITE_PRIORITIES` is gone.
  - Dive HUD: the "Data: GMRT +" chip and its placement code (`DataCreditsLayout.ts`) are removed. The full CC BY 4.0 credit (citation, GMRT and DOI links, "not for navigation") is in the pause menu's new "Data credits" view. Reason: the chip did not matter during play. The Journal site page is a later package.
  - Touch: the pause menu's "Controls" becomes "How to play", a picture-first page with no key names. Photo mode shows "Capture" and "Drag to orbit · pinch to zoom" on touch, and a shorter key hint on desktop. Contextual hints no longer say "press".
- **f-journal-mobile:** the Journal is reworked for phones (owner: "hard to navigate on mobile"). On a narrow screen or touch landscape it is a full-screen sheet with a compact sticky header (back arrow, title, Close as an icon button), list-first navigation (sites with `3/8` badges, then a site page with large entry rows, then the entry) and no contents tree or "Contents" button; the back arrow goes up one level. "Show spoilers" left the header: it is a proper switch under the tree on desktop and at the end of the contents and site pages on a phone. The "N / M LOGGED" count moved to the tree footer (desktop) and the front page chips. The site page is now summary, progress chips, entry rows, then one collapsed "About this site" (was "More about this site") with facts and hazards listed once: briefing and catalogue facts are merged with near-duplicates dropped, and the hull-rating line is removed from hazards (the meta line states it). The sentence-style progress line and the "Read the entries" button were replaced by chips and the rows. The site's data credit (GMRT, CC BY 4.0 link) is the page's last line, replacing the HUD chip. Front-page site cards show a `3/8` badge instead of "3 of 8 entries logged". The Overview group is no longer called "About the site", and the honesty note moved below the site list. Desktop keeps its two-pane layout. Specs that pinned the old header and contents toggle now use `tests/e2e/helpers/journal.ts` helpers that drive both layouts.

- **f-e2e-regress:** Arcade Lost City opening chase offset now `chaseOffsetXM: -8, chaseOffsetYM: 30` (was -20, 8): the taller scan card on 844x390 phone landscape (card bottom 115 px) had caught the carbonate tower tip (y 117-118 px); the tip now sits at about 124-129 px. Chase radius stays 66. The Blake reticle spec now slides SCAN over the contact itself, since the card, reticle and Scan share one target and the contact opens on-axis.

- **f-hud-overlap-fix:** desktop and tablet scan stack top is now `max(112px, 15%)` (was 84px) so the top-centre `New discovery` notice (72-109px) no longer overlaps the scan card, tutorial hint or objective chip at 1280x720; the 1390 sweep now settles the ResizeObserver-driven layout before measuring and picks a genuinely out-of-range spot (procedural deep-coral targets at Hudson Canyon and Kamaʻehuakanaloa were landing in range of the fixed +10000 m offset).

- **Scan card and Scan share one target:** the scanner now promotes its scan candidate (in-cone and in range, mission objective first, then nearest) to the card/reticle/prompt contact, so with two contacts in range the card names exactly what pressing Scan scans instead of a nearer off-axis contact. Reason: bug-hunt 1330 showed one name on the card and another scanned. No visual change.
- **1320 Monterey wall-foot / Endurance sonar:** Monterey rockfall now has irregular patches, separated blocks, varied sizes and runout across the apron onto the seabed; scar blocks scatter farther from their source. Wall geometry, support checks, instance counts and Low-tier behavior stay intact. Endurance contours now trace its shared authored ice-scour relief above the local plain, replacing the straight survey-plane stripes; absolute depths still drive the palette and depth readout. Authored contours omit surveyed-depth labels. Reason: the boulders read as a neat row and the minimap stripes obscured the hull plan. Two review rounds and validation limits are recorded in `plan/progress/1320-f-monterey-endurance-small.md`.

- **f-titanic-sky:** Titanic sky haze lifted (`ABYSS_HORIZON.hazeColor` 0x1d2e38 to 0x223743, peak elevation 0.4 to 0.3). The old 0.025 dome luminance ceiling capped the sky at a ~1.4x gradient, a flat void; the test ceiling in `titanicHorizon.test.ts` is deliberately raised to 0.035 (director-approved). Floor, contrast and fog-match checks unchanged; Titanic only.

- **1310 full-E2E camera follow-up:** restore Lost City's Arcade chase/reset arm to the required 50 m, bringing the tower back within the existing 95 m camera-range bound; remove its extra camera-height bias so the closer hull still clears the portrait HUD. Authored lateral portrait cameras now aim horizontally through the sub, keeping Challenger's hull centred while retaining lander separation. E2E assertions remain unchanged; unit checks retain exact reset/photo/mode expectations, tighten Lost City's range bound to 95 m and add exact portrait hull-origin centring. Reason: the orchestrator's full run exposed conflicting camera tuning and portrait aim contracts.

- **1310 F-TITANIC-SKY-CHALLENGER-BOULDERS:** Titanic's existing water dome has a darker crown and a lower faint haze peak, adding depth above the horizon within the unchanged abyss brightness ceiling. Challenger's sparse boulders are larger (size multiplier 1.1 → 2.6), and a soft 12% baked shadow separates the lower trench rise from the lander's floor. Instance counts, draw calls and triangle budgets stay unchanged; all-tier opening geometry checks include rocks in lander and amphipod sightlines. Reason: DIRECTOR items 6–7, flat dark sky and cobbles too small at 45 m. Browser captures and full E2E remain blocked by sandbox permissions; details in `plan/progress/1310-f-titanic-sky-challenger-boulders.md`.

- **F-SCAN-CARD-OBJECTIVE:** the scan card's "where next" guidance (name, range, TURN/RISE/SINK) now follows the active mission objective when it is unscanned, instead of the nearest contact (Titanic after the bow scan used to point at mid-site debris, not the stern). The scan prompt and `candidateId` are unchanged, and the card shows under the same conditions. Reason: on touch the mission panel is hidden, so the card was the only "next" signal and it pointed at an optional contact.

- Blue Hole bowl: terrace beds in the baked vertex colour get crisper lit lips (stronger at depth), darker riser foot occlusion and a wider per-bed tone range; blotchy sediment mottling is suppressed on the wall; the gallery-mouth sectors now terrace below the seat (r < ~135 m) instead of staying a smooth ramp; sponge, tube and whip clumps on ledges are roughly 2x denser and 1.6-2.2x larger so they read at gallery range; horizon fade eased to [80, 260] m. Reason: DIRECTOR backlog item 5, bowl still read as a smooth ramp. No new textures.
- **1250 F-SONAR-FLAT-SITES:** flat minimaps choose contours and hillshade from local relief, fade contours beneath the wreck, and retain faint range rings with a gentler depth tint. Hull plans now follow authored prop dimensions and headings; small contact halos respect sensor visibility and keep objectives clear. Endurance keeps measured contours beneath its existing scour shading. Relief-rich views, including Blue Hole, keep their rendering and HUD dimensions are unchanged. Reason: flat seabed and overlapping scan-radius halos obscured the wreck footprint.
- **1260 new-player flow audit:** the tutorial remembers headlights, scan and Photo/Journal actions done before their step, so an opening scan is not requested again later; opening Journal through Pause now counts, as the touch prompt recommends. Capture tools now support 844×390 discovery shots and keep Journal/debrief navigation on touch.
- **New-player flow recapture:** on phone landscape the "New discovery · +RP" notice sits bottom-centre instead of behind the scan card, and the scan card's "PITCH TOWARD TARGET" hint on touch now reads "RISE TOWARD TARGET" / "SINK TOWARD TARGET" (touch has no pitch control; the ballast slider is the vertical aid). Reason: the notice was unreadable on 844×390, and the touch hint named a control that does not exist.

- **F-LOSTCITY-5 (Lost City columns):** carbonate towers gain vertical flow striations (shader, all tiers), brucite fins round each vent lip, and the slope gains dark silt pockets and pale drifts at unchanged mean brightness.
- **f-endurance-hull:** Endurance opening camera pulled in (chase arm 98 m to 70 m, side offsets retuned; the unit test now expects the authored radius rather than the global one), so the 44 m hull spans about 380 px of the 1600 px first frame instead of 280 px, with the sub, scan card and minimap still clear. Hull planks now vary strake by strake from tannin-stained brown to bleached grey, the poop and waist gain broken bulwark ribs, and the rails carry sparse anemone and sponge clusters (same instanced draw calls; Low keeps its smaller budget). Hull length and beam unchanged.

- **f-ci-triage2:** refresh 598 completed browser-test duration weights from all 30 reports of green hosted run `38116826645`; actual shards with the stale pre-fix weights took 5.7–21.2 minutes. The refreshed 30-shard plan estimates 17.2 minutes per shard, preserves skipped/unexecuted estimates and every assertion, and adds no coverage cuts. Record inherited cuts from `4fa89cd`/`99c384b`: hosted CI skips the 16 `f-bughunt-1090` chase-arm travel cases (software GL misses the unchanged movement/frame floors) and the `d-flow` Home/Dive-again case (two boots exceed its unchanged 120-second limit); both still run locally.
- **1220-f-pacing-gaps:** Challenger Deep, Hunga Tonga and Hudson Canyon now pair their opening scan with a nearby required survey on real GMRT bathymetry (817 m, 660 m and 555 m away). The north inner wall, shallow caldera floor and shallower north canyon wall remain optional longer surveys. Briefings, hints and Journal entries describe the new routes; old saves retain earned route credit. Removed all remaining long-gap exceptions from the 1.5 km pacing test. No rendering changes. Details in `plan/progress/1220-f-pacing-gaps.md`.
- **f-challenger-tone:** Challenger Deep seabed tone: cooler, darker grey-olive silt with less warm stain and slightly denser fog, so the 10.9 km floor no longer reads as a sunlit beach; other sites unchanged.
- **f-bluehole-map:** the Great Blue Hole minimap shows the reef flat outside the hole as one calm radial depth gradient (pale turquoise at the rim easing to soft blue, `blueHoleSonarReef`) instead of the measured reef-top noise shaded as camouflage-like coral and sand blotches; the hole interior, contour rings and depth labels are unchanged, and other sites are untouched.

- **f-monterey-wall:** the Monterey canyon wall silhouette is eroded instead of stacked: five seeded slump scars per wall (scooped amphitheatre with a steep headwall, pale silt floor, darker headwall shading; they notch the crest), per-bed ledge reach varies along each bed (pinches out, then juts), and up to 15 larger fallen blocks rest on the apron below the scars. The fallen blocks replace ordinary rubble, so instance counts are unchanged; no new draw calls. Low tier skips scars (no fidelity wall) and rubble as before. Reason: wall outline read as stepped slabs.
- **f-challenger-seabed:** the Challenger Deep floor around the lander gets relief: far denser scatter (dropstones 14, cobble rubble 24, boulders 1.6, burrow mounds 14 per 1000 m2, larger size multipliers; tier density still scales it, so Low builds a quarter) and baked vertex-colour sediment tone (warm/cool patches and faint current drift lines, under 15% on the floor; slope shading unchanged). No new draw calls (existing instanced scatter kinds). Reason: the seabed read as flat and bare.

- **f-endurance-sky:** the Endurance backdrop dome is a lit water column instead of a near-black void (`upperColor` 0x2c5266, `hazeColor` 0x4a7a8c, haze peak 0.32; new optional `fogLift` and `fogHaze` look fields on `TitanicHorizon`, defaults unchanged so Titanic is untouched; Endurance mixes 45% haze colour into its fog so the horizon ring matches). The Endurance sonar drops its parallel tilt contours (the real 6 m plane only produced stripes) and shades the ice-scour swells around the hull instead, using the same ridge layout as the 3D mesh (`enduranceRidges`, `enduranceScourHeight`), with a hull footprint glyph and a dark disc under the sub on flat sites. Reason: dark void above the horizon and a five-stripe minimap.

- **f-beebe-trunk (pass 2):** the Beebe hero trunk's vertices were being claimed by the shorter side stacks (owner chosen by height fraction), so it read as a flat brown cone; the closest stack axis now owns each vertex. The trunk gets ochre/orange crest colour on upward faces and band crests, near-black undercuts, soot at the orifice and less pale anhydrite; flange rims are less spiky (scallop 0.32 to 0.24, wider end pinch); `chimneyCrust.amount` 0.16 to 0.08. Reason: the colour bands were washed out by the grey-beige mineral tint.

- **f-bluehole-wall:** the grotto wall prop (`stalactites.ts`) gains stratified ledge geometry (each bed projects a lip that returns into a recess, uneven bed thickness) and four shallow partial notch bands, and its vertex colour now grades from cream-ochre near the lip to cool blue-grey toward the foot, with lit ledge lips and shadowed recesses; the terrain bed tint (`blueHoleTint`) gets stronger bed and joint contrast. Vertex colour and geometry only, no textures, tone floors keep it readable. Reason: upper wall read as flat cream at gallery range.
- **f-bluehole-floor2:** the gallery shelf's grey squiggle contours came from the shared rock detail map on the apron and wall props (and the terrain breakup pattern), not the terrain albedo; those props now use vertex colour only (sediment bands by height, darker hollows, pale sand pools) and the Blue Hole biome sets `contrast: 0` with stain and patch off (the breakup path in `terrain.frag.glsl` is gated off at contrast 0, no other biome affected). Geometry: four ragged 1.7 m steps cut into the gallery-mouth shelf (`blueHoleApron`), three extra 2.5 m steps on the bowl shelf, and talus mounds at riser feet in the heightfield (`blueHoleTalus`, no draw calls). The Blue Hole minimap shades the flat reef platform as patch reef, sand and lagoon blue outside the hole (`blueHoleSonarShade`, only when the hole is on the tile; shared-ramp test unchanged). Reason: floor read as a smooth grey ramp and the map as a flat teal square.

- **f-rusticles:** wreck rusticles (Titanic, Bismarck) are now thin, drooping strands in clumps under rails and edges, with varied length and thickness and an ochre-to-brown colour, replacing large uniform orange spikes that read as thorns.

- F-SONAR-FLAT (sonar minimap, flat sites only): relief that spans under about 0.06 m/m of the view (Titanic, Endurance, abyssal plains, Hunga Tonga) now gets a local-relief contour step (about six lines across the actual relief, 1 m floor), a hillshade gain boost (up to 8x), a subtle tint by depth within the view, faint dashed range rings every quarter span about the sub, and a soft dashed footprint halo under each contact at its scan radius. All effects fade to zero as relief rises, so Blue Hole and other sites that already read are unchanged; HUD size and the shared palette ramp are untouched. Reason: the Endurance map was vertical stripes and the Titanic map a flat teal square with no footprint or objective context. `sonarFlatProfile` and `sonarLocalContourInterval` are unit-tested.
- F-CI-HEAVY-SPECS (test only, no game change): on hosted CI (`CI` set) the 'high' tier first-minute cases of `f-verify-1000` and the 'Low opening and real 60 s idle render' per-site test of `f-bughunt-1090` are skipped; those cases continue to run locally. Reason: software GL on hosted runners cannot sustain their frame counts (timeouts and frame-count misses); assertions and counts are unchanged.
- F-PHONE-CAMERA (phone landscape 844x390 touch only; desktop and portrait unchanged): the camera slides the picture 14% left (a projection view offset, so chase arm, collision and aim are untouched) so the sub and wreck sit clear of the PHOTO/SONAR/SCAN thumb zone at Titanic, Endurance and Lost City openings; mission titles use a shorter phone label (Lost City dive, Lighthouse Reef) instead of ellipsizing. Reason: sub hidden under buttons and truncated titles on phones. (A Blue Hole-only sonar depth curve was tried and dropped: sonarPalette1200 requires one shared relief ramp.)
- F-PHONE-PASS (phone landscape 844x390 only): compact sonar map 96 -> 120 px so relief and markers read, with its tiny contour labels (about 4 px on screen) no longer drawn until the map is expanded; scan target stack and credit chip moved right/down to clear it; mission title drops the "MISSION ·" prefix on phone landscape so the name is not truncated. tools/golden-shots.mjs phone layouts now use isMobile and tap, so touch HUD is captured.

- **f-beebe-blobs:** Beebe seabed reads as dark basalt-stained sediment: sand slot darker (colorA 0x655f57), lower contrast (0.62), finer and weaker ripples, darker stain, all in the Beebe biome only. The pale tan lumps beside the sub were the apron talus (`beebe-seabed-talus`, painted with the bright ochre apron stain) and hard-edged pale tops on habitat chunks, not the terrain shader; talus now takes a dark rust stain and habitat chunks a soft dust gradient. Chimneys 2-3 are muted toward the hero's colour. Beebe snapshots (beebeIsolation, beebeScatter, terrainMerge1140) re-baselined; other sites unchanged. Reason: plaster-like lumps hurt the documentary-still read.
- **f-beebe-chimneys:** Beebe chimneys 2 and 3 now use the hero's crusted-flange profile and ochre/rust/coal colour bands (new `geo/crustChimney.ts`, shared `geo/crust.ts` painter; per-chimney height, lean, flange and flute counts in `BEEBE_SIDE_CHIMNEYS`); still one mesh and one draw each, Low keeps a coarse mesh. Hero flanges get a rounder, thicker lip and softer crest and scallops (fewer sharp tips). Beebe habitat rubble columns are knobbly and basalt-dark instead of pale tan, and scatter rubble is darkened (`rubbleDarken`). Reason: chimneys 2-3 were smooth dark cones that did not match the hero, and flanges read spiky. Dev tool `tools/beebe-chimney-shots.mjs`; beebeIsolation snapshots re-baselined.

- **f-beebe-trunk:** Beebe hero chimney gets overhanging, irregular sulfide crust flanges and knobbly nodules (new `crust` option and `crustBand()` in `spire.ts`, shared by relief and vertex colour), coal-black recesses with ochre, orange and sulfur-yellow oxide on band crests, and a denser trunk mesh on non-Low tiers (Low keeps its triangle budget; draw counts unchanged). Beebe vent smoke is now charcoal (mission override `smokeColorSulfide`, opacity 0.9) instead of pale grey; the shared mineral-crust tint on the chimneys is halved (0.32 to 0.16). Reason: the trunk read as smooth plaster and the smoke as grey haze. beebeIsolation and terrainMerge1140 snapshots re-baselined.

- **f-lostcity-tower2:** Poseidon tower and its lesser spires repainted as pale, near-white carbonate (lighter palette, grey-brown troughs and heavy seams cut back) with fine vertical flow striations; each tall spire's vent mouth gets a white brucite fringe plus a ring of soft additive points (one Points draw, all tiers). Golden pose for Lost City shots 2 and 3 now looks at the Poseidon summit so the orifice is in frame (`tools/lostcity-poses.json`). Reason: the trunk read as a brown clay cone.

- **f-endurance-scene:** Endurance gets ten low ice-plough ridges 55-170 m out (one unlit vertex-coloured mesh, ~3k triangles, fogged into the water), a paler water band above the horizon (per-site `HorizonLook` on the shared dome; Titanic unchanged), larger dropstones and a few erratic boulders, and a lighter weathered-oak hull with shrouds, yard stubs and a low sediment skirt. Reason: the wreck was small and dark on a flat plain under a featureless void. Two byte-identity snapshots (beebeIsolation, beebeScatter) were re-baselined because the Endurance biome and scatter changed.

- **f-bluehole-overhangs:** Great Blue Hole bowl gains rock-awning "ledge" scatter slabs (dark undersides, a real overhang read a heightfield cannot give), clustered capsule "tube" sponges, denser sponges, and four extra wall notches. Adds two instanced scatter draws at this site only.

- Challenger Deep (f-challenger-lander): the lander marker is now a purpose-built `benthic-lander` geo feature (three legs, yellow flotation, bait cage, mast, orange flag, strobe; 3 draw calls) at 9 m footprint instead of a small orange debris pile, and the trench wall gets baked vertex-colour relief (lighter upslope gradient, faint terraces); opening range 34 -> 30 m. Reason: the lander was unreadable in the opening frame.
- First-discovery fixes (f-firstdiscovery-fixes): the scan completion card now titles the target with the objective name the player saw (e.g. "Beebe-125 black smokers") instead of the guide entry title, which could differ in wording; the Journal still uses the guide title. The tutorial "Move and turn" step completes on either a sustained thrust (0.8 s) or a sustained turn (0.5 s), instead of needing both, so a player who only drives or only turns is no longer stuck on it. Reason: owner's unaided first-discovery capture. Phone input uses the same axes, so phone behaviour is unchanged.
- **1210 merged-work verification:** restore Titanic's documented voyage route, sinking interval, approximate people aboard, Argo discovery timing and 1986 Memorial Act after the fact-check rewrite cut them. Distinguish the recovered 17-ton Chunk from its conserved 15-ton Big Piece and 2-ton Little Piece, restore the operator's exhibit locations, and remove one duplicate WHOI source link. Add factual-retention regressions and extend the existing camera clearance audit to 844×390 without changing any assertion or tolerance. Evidence and browser limitations: `plan/progress/1210.md`.

- Lost City carbonate towers: flow-stone look with 22 meandering vertical ridges on the main trunk, much weaker terrace shelves, ridge-aligned crest/trough colouring (grey-brown troughs, faint blue-green film near the base), deeper and wider dark vent mouth. Cut: saucer flanges removed from the main trunk and the lone chimney, and reduced to a rare small one on lesser spires (Lost City tower triangles drop; terrainMerge1140 snapshot updated).

- Great Blue Hole bowl (f-bluehole-bowl2): ragged shelf lip with rubble ridges and a stepped main riser (extra ledge knots), a 30 m colour feather from warm shelf to cool wall, stronger per-terrace tone and darker blue lower walls; wall sponges are now closed capsules (muted colour, 12 instead of 34 to stay in the Low triangle budget). Blue Hole snapshots updated.

- **f-mission-pacing:** Blue Hole's second required target is now the Eastern stalactite gallery (270 m from the first, was the outer drop-off 4.5 km away, now optional). Monterey's second required target is a new real-terrain "Canyon floor, 1,000 m" scan 645 m south of the north wall (was the upper channel 14.6 km away, now optional). New `tests/unit/missionPacing.test.ts` caps consecutive required gaps at 1.5 km per site; Challenger Deep, Hudson Canyon and Hunga Tonga remain listed as known long gaps. Details in `plan/progress/f-mission-pacing.md`.

- **1160 debrief verification:** added unit coverage for zero/one-scan action order, callbacks, More reset and non-resumable/free-dive fallbacks, plus a two-pass browser regression spec for Titanic, Beebe and Blue Hole at 390×844 and 1280×720. Browser execution is blocked by localhost binding permissions; acceptance remains pending in `plan/progress/1160.md`. No product behavior change.
- **1140 post-merge bug hunt:** repair Lost City's reversed grey-blue mineral blend, remove per-rock Beebe geometry warnings, and keep zero-radius irregular spire tips finite. Hoist spire profile setup and restrict Monterey bed-colour allocations to canyon scarps. Add four Low-tier buffer snapshots, finite-buffer/draw-budget checks, mineral continuity and shared-scarp isolation regressions. Existing assertions and snapshots retained; performance follow-ups and blocked browser validation are recorded in `plan/progress/1140.md`.
- **1130 gate follow-up:** portrait phone tutorial docking now shares the touch controls' effective scale, row sizes and gaps, keeping the card eight pixels above their full height at enlarged UI sizes. Reason: the fixed 176 px offset overlapped the slider and button grid at 390×844 / 150% UI, causing five full-suite failures. Control sizes, tutorial actions and all existing assertions are retained.

- **1130 Beebe biome-scatter rocks:** the remaining rounded pillow-lava scatter and pale carbonate-tinted fragments now use clipped, faceted basalt blocks with dark vertex colour, sulfide patches and a light sediment dusting. Beebe opts into the finish; all other sites retain their geometry and colours. Existing instance placement, materials and three scatter draws are unchanged, and pillow geometry falls from 140 to 80 triangles per instance. Reason: the biome scatter still read as pale eggs after the apron rubble fix. Cockpit capture and full browser checks are blocked by this session's sandbox; see `plan/progress/1130.md`.

- **f-debrief-zero:** a debrief with 0 scans now makes "Keep exploring" the single filled primary button and shows "Dive sites" as a quiet link (it was the other way round, contradicting "Next: Face a target and hold Scan"). With 1+ scans, or when the dive cannot resume, nothing changes. `f-debrief-720` spec asserts the new round-1 primary. The target-bracket/label overlap (firstminute finding 3) was already fixed by f-hud-overlap.

- **f-hud-overlap:** on tall portrait phones the tutorial coach card now docks just above the touch controls (was over the lower sub and the base of the scan target). On desktop the on-screen target label sits below the target diamond so the centre scan bracket no longer crosses its text. UI placement only. `tools/firstminute-shots.mjs` gained a `phoneland` (844x390) layout.
- **f-ci-triage:** retain all 600 first-minute simulation/render frames and safety assertions at every site/tier/viewport, but cut intermediate drawing-buffer resolution to 25% during the soak because hosted software GL exhausts the 300 s budget. Opening, end-of-minute and Journal screenshots still use full tier resolution. Apply the same temporary resolution reduction during real held-input scan journeys; every original per-frame clearance, two-minute completion, <30 m transit, Journal and debrief assertion remains. Split Lost City Medium desktop Poseidon tower 2/3 by vertical drift; all three drifts and eight warm-up/eight measured frames remain. Wait for the requested mission document before advancing the clock in the 960 navigation matrix, and for the credits toggle handler before measuring Monterey portrait HUD overlap. Retry Chromium installation once within its existing five-minute step budget.

- **f-firstminute:** the mission briefing eyebrow no longer shows the raw site slug (`BEEBE-VENT-FIELD`, `LOST-CITY`, `MONTEREY-CANYON`); hyphens render as spaces. Added `tools/firstminute-shots.mjs`, a Home to debrief first-minute screenshot walkthrough (desktop 1280x720 and phone 390x844). No gameplay or layout change.
- **F-1110:** fact-check Lost City, Beebe, Great Blue Hole, Monterey and Titanic
  Journal/scan copy against primary sources; correct Beebe’s survey year and
  Beebe-125 name, marker distances and shrimp text, credit Titanic’s joint
  discovery leadership, and tag authored Beebe markers once through the existing
  Journal provenance path. Sources and verification: `plan/progress/F-1110.md`.

- **F-MONTEREY-STRATA:** the Monterey canyon wall no longer reads as even corrugated stripes. Bed thickness is skewed (many thin beds, a few massive ones), ledge depth and overhang follow per-bed hardness and vary along the wall, slump scars are deeper, and each bed has its own muted albedo (olive, tan, grey, dark olive, buff). Vertex-colour and displacement only: no draw-call, triangle or tier change.

- **f-beebe-rocks:** Beebe's seabed boulders are now angular, plane-clipped, noise-displaced rocks with flat shading, dark basalt vertex colour, rusty sulfide staining and partial burial, replacing the pale smooth lumps; the sand apron edge is feathered with multi-scale noise and angular bays and a wider height/lift fade so it is no longer a clean ellipse. Beebe only (other talus users keep their lumps via an opt-in rock builder). Same single merged rubble mesh, no new draw calls, colliders or scan targets; the previous radial edge-colour tint on the rubble was dropped. Low tier uses 80-face rocks.

- Lost City carbonate towers (f-lostcity-trunk): trunks get jittered, uneven terraces plus slow swells instead of evenly stacked plates; fewer and narrower flanges; vertex-colour flow streaks, white/cream/grey-blue mineral variation and a dark vent mouth with a deeper funnel; shader albedo contrast eased (0.32 to 0.2) to cut grey blotching. Colliders, scan targets, materials and draw calls unchanged.

- **f-bluehole-atmos:** Blue Hole bowl grades from warm tan at the rim to teal-blue with depth (vertex tint plus a bluer, earlier depth shade), each tread gets its own tone and width gradient, the first riser's lip and shadow are softened, the gallery apron and lower wall cool toward teal, and pendants are thicker, more tapered and irregular with varied length and lean. Colour and geometry only; no new meshes or draw calls.

- **f-bluehole-apron:** Blue Hole shelf and apron vertex tint now carries sediment patches (tan sand, grey-brown silt, olive algae film, darker rubble beds, scour streaks and ripples) instead of one beige value, with a pale lip and dark foot-shadow at the first riser. Baked in vertex colour only; no new draw calls.

- Added a Monterey Canyon portrait (390x844) HUD regression test: sonar, readouts, scan card, objectives, tutorial card, touch controls and the open Data credits panel keep separate space, and none covers the submarine. No layout change was needed; the overlap seen in an earlier golden capture no longer reproduces.
- Phase F, F-1050: replace Lost City's straight, narrow side fingers and cut
  rims with broad buried feet, stronger taper, lobed crust and uneven crowns.
  Seat roots against the parent's rendered triangles and share its lean, so
  irregular columns cannot leave fingers floating. Pale crust uses existing
  vertex paint; draw calls, triangle counts, scan targets and site facts are
  unchanged. Reason: director review found tubular fingers and unverified Low
  views. Capture attempts and the outstanding Low desktop/phone acceptance
  are recorded in `plan/progress/F-1050.md`.

- **f-titanic-monterey:** Titanic distant seabed now fades into the water over 110-650 m (was 180-780 m), softening the flat haze band above the seabed. Monterey Canyon opening starts 34 m from the north wall (was 16 m) with a 64 m chase arm, so the sub sits clear on the sand with the wall beyond; opening sablefish and sea pens moved ahead of the sub to stay in the opening frame.

- Phase F, F-BLUEHOLE-BOWL2: Blue Hole bowl colour and relief shading. Baked
  vertex tint (warm tan to ochre to grey-brown by depth, per-bed tone with dark
  joints, ambient occlusion at riser feet) replaces the fragment strata for this
  site only; gallery wall and apron repainted with stronger bedding contrast and
  a shadowed foot; pendants are now tapered, ribbed and bent rather than smooth
  cones (footprint, foot rule and envelope tests unchanged). Reason: golden
  2026-10-09 read as a smooth low-contrast beige surface.
- Phase F, F-GOLDEN-950 follow-up: reduce Endurance's opening heading offset
  from 16° to 8° and move its lateral chase camera offset from −26 to −38 m.
  Reason: the old heading produced a 0.96126 facing dot product, failing the
  unchanged E2E requirement of > 0.98. Camera separation retains the strict
  phone-reticle clearance without turning the sub away from the wreck. Add
  the exact facing regression across every tier and the 1280×720 E2E viewport.
  No assertions weakened or content cut. Evidence: `plan/progress/F-GOLDEN-950.md`.

- Phase F, F-GOLDEN-950: bring Challenger Deep and Endurance's openings
  closer to their sampling marker / wooden hull, shorten and offset their
  chase cameras, and add site-local neutral abyss fill, thinner fog and
  stronger existing lamps. Stage one budgeted amphipod group at Challenger
  and one anemone group attached to Endurance's timber, using the existing
  Journal Game addition tags. Replace distant, nearly empty first-frame
  defaults because the seabed and targets disappeared into fog. Add both
  sites to the golden tool and real-tile opening checks across every tier.
  Fresh before/after captures and rendered acceptance remain blocked by
  sandbox preview/Chromium restrictions. No content cuts. Evidence:
  `plan/progress/F-GOLDEN-950.md`.
- Phase F, F-MISSION-940: start Blue Hole's default mission with the scenic
  stalactite gallery and one required eastern atoll-edge survey; make the western
  edge optional. Start Monterey's mission with the north canyon wall, retain the
  upper channel, and make the canyon head optional. Reason: these missions
  skipped the scenery shown by free dive and golden captures. All five hero
  missions now share free dive's opening with the first primary within 120 m,
  without changing spawn heuristics or art. Preserve legacy route credit and
  add Low/Medium/High spawn regressions plus optional `GOLDEN_MODE=mission`
  captures with a `-mission` suffix. Evidence: `plan/progress/F-MISSION-940.md`.
- Phase F, F-BEEBE-930: blend Beebe's main smoker sediment apron with the
  surrounding 850 seabed using its existing world-space material and shared
  texture uniforms. Remove the pale radial tint while retaining the noisy buried
  edge, all chimney/clump geometry and opening composition. Reason: the plain
  cream patch read as a plate in close-ups. The blue oval is the cockpit bezel;
  shared cockpit rendering is retained. Evidence: `plan/progress/F-BEEBE-930.md`.
- Great Blue Hole wall: irregular stepped terraces (treads, steep risers, crest lips and undercut dips) between about -34 and -100 m, via `blueHoleTerraces` in the carve; both gallery mouths are masked out so the stalactite gallery is unchanged. Heightfield-only, so mesh, physics and collision agree.

- Lost City towers: irregular carbonate columns (twisting elliptical sections, partial one-sided ledges, meandering flowstone ridges, dark flow seams) with leaning side fingers; the saucer flanges are fewer and narrower (main tower 7 to 4) so the silhouette is no longer stacked cones.

- Blue Hole bowl: darker lower walls (depth shade 30-105 m), stronger limestone strata, a horizon fade (new biome `horizonFadeM`) that eases the distant seabed into the water colour, sponges on walls and floor, and a larger blue tang. No cuts; the stalactite gallery is unchanged.

- Phase F, F-FIDELITY-875 (870 retry): enable terrain fidelity around the Blue
  Hole shaft/galleries and Lost City's Poseidon opening, with site-tuned local
  density, cubic survey reconstruction and filtered relief normals. Preserve
  Low terrain buffers and existing prop art. Add real-tile carve regression
  tests and strict Medium frame-budget guards for all golden poses. Reason:
  coarse terrain steps weakened the openings; the repaired Monterey carve now
  survives cubic reconstruction. Static geometry checks pass; rendered budgets
  and paired visual QA await an unrestricted browser run. Evidence:
  `plan/progress/F-FIDELITY-870.md`.
- Phase F, F-BRIEFING-900: lead mission briefings with objectives, show at most
  three prioritised facts and hazards each, and move the summary, remaining
  bullets and controls into “More about this site”. Retain the complete mission
  overview in the same Journal disclosure before the first scan. Keep Begin
  dive as the only filled button, make Free dive a text link, and compact Start
  into “near the first target / at the surface”. Tighten the phone layout while
  retaining 44 px targets and the Titanic memorial note. Reason: the first dive
  was preceded by a wall of copy and competing actions. Verified facts are
  unchanged; rendered phone fit and after screenshots remain blocked by the
  sandbox. Evidence: `plan/progress/F-BRIEFING-900.md`.

- Phase F, F-VERIFY-920: sample near mesh triangles for collision, POIs, prop
  seats and scatter on carved sites at every tier, including detail-off mode.
  Move Monterey's opening approach back 4 m to retain the seated wall's first
  scan on Low. Reason: continuous collision differed from the rendered carves
  by up to 30 m. Add shipped-tile Low/Medium/High and cubic-carve regression
  coverage; record remaining mesh fidelity and camera arm issues in
  `plan/progress/F-VERIFY-920.md`.
- Phase F, F-MONTEREY-860: lift Monterey's ambient fill with a more neutral
  tint and a modest hemisphere light; extend and strengthen its submarine
  lamps. Stage two Pacific hake schools, a few factual sablefish and a sea-pen
  field near the opening through the existing life pool, retaining Low's caps.
  Aim the opening four degrees closer to the North canyon wall so its first
  scan remains immediately available across tiers. Reason: the opening was
  dark, teal and sparsely populated. Add sourced sablefish Journal copy;
  paired screenshot review is pending sandbox browser access. Evidence:
  `plan/progress/F-MONTEREY-860.md`.
- Phase F, F-BEEBE-850: vary Beebe's outer seabed through existing sand/rubble/basalt
  slots, cooler sediment/cobble patches and stronger ripples; reuse 780's distant
  seabed fade to fog. Add tier-scaled tube-worm/mussel clumps and chimney rubble on
  the three smokers' cooler flow margins, and widen/elevate only Beebe's opening
  chase view so hull length reads beside the main stack. Reason: the outer floor
  was sparse and flat orange, with a hard skyline and foreshortened sub. Frozen
  non-Beebe rendering fingerprints guard isolation; rendered after QA remains
  blocked by sandbox browser/localhost restrictions. Evidence: `plan/progress/F-BEEBE-850.md`.

- Phase F, F-PHONE-HUD-890 gate follow-up: dock the short-portrait tutorial below
  the submarine, preserve the compact flex scan card against ExploreNotice's
  small-landscape grid rules, and restore inline powered readouts with tighter
  supplies/current rows. Reason: external full e2e found six small-phone overlaps
  and Realistic Surface telemetry crossing the action buttons. Retain every
  assertion and live readout; external browser revalidation remains pending.
- Phase F, F-PHONE-HUD-890: compact the phone HUD around the scene. Keep the
  scan card's target, range and turn hint; suppress the duplicate waypoint
  chip and mission instruction while that card is visible. Collapse sonar to
  96 px with tap expansion, combine depth/speed/status/hull into two core rows,
  dock a two-line tutorial above the controls with one Skip action, and move
  Data credits below the small sonar. Reason: the first-minute phone HUD hid
  the submarine. Desktop layout, scanning and tutorial progression are unchanged.
  Static gates pass; fresh browser captures are blocked by sandbox port/browser
  restrictions. Evidence and rerun commands: `plan/progress/F-PHONE-HUD-890.md`.
- Debrief and Journal first-session polish (debrief-journal). Partial dives now
  read "Back at the surface" with "You found N of M — the rest are still down
  there." instead of "Dive ended / Primary objectives unfinished". The debrief
  shows one filled primary button plus at most two quiet text links; remaining
  actions sit under a "More" disclosure. The Journal collapses every unscanned
  target of a site into one "N more to find" row instead of "Unscanned target
  2..7" rows. Reason: the old wording read as failure and the dead rows and
  five actions were noise.
- Phase F, F-BLUEHOLE-770 second gate follow-up: fit the hidden cockpit before
  the save-soak resource warm-up. Reason: its first render callback replaced
  three Low-tier placeholder geometries after Three captured the render list,
  making one warm-up differ from two. Reproduce the allocation sequence using
  Three's geometry registry; retain every exact browser count assertion.
- Phase F, F-BLUEHOLE-770 gate follow-up: advance real frames in the paused-clock
  animal-toast fixture until the eight-second opening delay releases guidance.
  Warm resident scene resources before save-soak GPU comparisons because Three
  allocates geometries on first draw and asynchronous opening views vary by reload.
  Preserve all text, geometry, dismissal, save and exact resource-count assertions.
- Phase F, F-BLUEHOLE-770: shorten the Blue Hole's scenic opening approach
  from 205 m to 100 m so the existing stalactite gallery is immediately
  scannable. Defer animal guidance during the first eight dive seconds while
  a scan card is visible. Reason: the distant gallery and stacked opening
  prompts weakened the first frame. Site facts and the Journal's existing
  Recreation tag are retained; browser screenshot review remains pending.
- Phase F, F-BLUEHOLE-830: replace the Blue Hole galleries' raised dome crests
  with low limestone ledges embedded in the rising wall, with pendants hung
  from the supported underside. Add shaft ledges, vertical solution fluting
  and fallen rubble through a Blue Hole-only prop; retain opening/contact
  placement and large rubble at Low. Reason: the opening showed a detached
  dark dome above smooth banded walls. Geometry/collision checks and orchestrator
  full browser gates pass; fix the missing process-log heading separation
  flagged by repository formatting. Fresh paired golden images remain pending
  sandbox browser/port access. Evidence: `plan/progress/F-BLUEHOLE-830.md`.
- Phase F, F-LOSTCITY-820: replace stretched Lost City chimney/flange UV flow
  detail with world-space triplanar carbonate albedo and packed normals, plus
  filtered close-range pore normals. Smooth and thin the irregular rounded
  flange lips and add knobbly column relief; preserve F-600 vertex beds and
  base life. Low omits detail normals and uses fewer flange samples.
- Phase F, F-VERIFY-740 second follow-up: route tutorial Skip actions through
  the existing completion handler so ending the tutorial displays its
  completion toast as well as saving progress. Retain contextual hint
  priority, toast lifetime and every Surface assertion; cover both Skip
  actions, normal completion and subsequent animal guidance in system tests.
- Phase F, F-VERIFY-740 follow-up: reflow short-landscape Realistic telemetry
  into three rows above the action controls, and place the portrait rotate
  prompt below measured telemetry. Preserve all live readouts and touch sizes;
  omit the next-dive mode notice for start-position-only edits because the
  fitted hull is unchanged. Release replaced terrain placeholder textures and
  wait for map readiness before exact save-soak GPU comparisons. Give the
  separate completion-toast fixture explicit animal-hint history; all text,
  containment, overlap and resource-count assertions remain strict.
- Phase F, F-VERIFY-740: audit Journal copy across all 13 sites; give staged
  wildlife one Game addition tag alongside secrets, and explain OBIS counts
  and sampled depths once on the front page. Correct Blake Plateau's habitat
  area versus survey area, Challenger's categorical pool ranking, Hunga's
  post-eruption diameter, and Kama'ehuakanaloa's grid-size comparison.
- Phase F, F-VERIFY-740: remove repeated Lost City/Monterey provenance caveats
  because entry tags now identify additions; retain scientific uncertainties
  and snapshot dates. Cut Monterey's unsupported 2.5 km offshore estimate,
  270 m / 700 m cross-section estimate and shelf-break identification from
  paragraphs and fact tables; their evidence limits remain in F-FACTCHECK-630.
  Replace Blake's editorial mound-identification caveat with a direct terrain
  description and remove the erroneous "subducting" label from Challenger's
  landward wall. No HUD elements or existing assertions were cut.

- Phase F, F-INTEGRATE-660: preserve horizontal camera framing on portrait
  screens and place tall-phone scan targets/hints below measured telemetry in
  its right column.
  Restore nine-second pressure/supply hints; retain twelve-second animal
  guidance and expire hints independently of delayed fade callbacks. Reason:
  the merged browser gate exposed clipped/covered portrait hulls and a changed
  hint lifetime. Preserve the retained browser assertions,
  authored opening poses and the duration-balanced CI shards.
- Phase F, F-CI-640: balance individual browser tests by recorded duration across
  20 single-worker CI jobs, finish every case in each shard, and upload timing
  artifacts. Synchronize browser checks with rendered frames and native touch
  input while retaining their existing assertions. Reason: red CI and uneven
  software-WebGL shard runtimes delayed integration.
- Phase F, F-FACTCHECK-630: correct Lost City and Monterey Journal, mission and
  wildlife copy against primary sources; clarify survey snapshots and authored
  interpretations. Retain placement, numeric settings and provenance tags.
- Phase F, F-VERIFY-650 credits gate follow-up: if the normal padded credits
  slot is exhausted, retry with 4 px viewport margins and HUD gaps while
  retaining the 120×48 minimum reading area and all obstacle checks. Reason:
  the 667×375 Beebe mission at 150% UI scale had no slot with 12 px margins
  and 8 px gaps, leaving the panel below its chip and offscreen. Preserve the
  existing browser containment, overlap and Escape assertions.
- Phase F, F-VERIFY-650: level only Beebe's 54 m opening chase arm by changing
  its vertical offset from -16 m to -38 m. Reason: the lone nearby scan
  contact projected inside the submarine silhouette at desktop, landscape
  and portrait aspects, with detailed hull geometry blocking its sightline.
  Surveyed-terrain regressions now check the complete reticle, hull framing
  and Reset camera at all four tiers. Retain all other Beebe pose settings.
- Phase F, F-TITANIC-HORIZON-670: give only Titanic a dim blue-grey water
  backdrop that brightens upward and slightly lift its far-field fog. Reason:
  near-black water above the sediment haze made the frame fall into a void.
  Preserve fog hue/density, hull lighting, ambient fill, lamps and grade; keep
  other sites on the existing path. Golden/pixel QA remains pending sandbox
  browser access; evidence: `plan/progress/F-TITANIC-HORIZON-670.md`.
- Phase F, F-BEEBE-FRAMING-680 gate follow-up: keep Beebe's hull facing the
  vents within the existing 0.98 facing guard by using an 11° heading offset,
  a -10 m lateral chase offset and a 76 m approach. Reason: the 24° turn cleared
  the chimney but pointed the hull away from its target. Preserve the original
  browser assertions and add facing coverage to the framing regression test.
- Phase F, F-BEEBE-FRAMING-680: turn Beebe's opening hull farther off the main
  smoker and tilt the short chase arm toward its seabed so the chimney clears
  the hull at desktop and portrait aspect ratios. Add a Beebe-only, vertex-coloured
  sediment apron with muted warm mineral patches and scattered sulfide rubble
  using the existing terrain and talus helpers. Reason: f27 hid the nearest
  chimney and left its surroundings dark and flat. Ambient fill and HUD are
  unchanged; fresh browser captures remain blocked by this sandbox.
  Validation and capture paths: `plan/progress/F-BEEBE-FRAMING-680.md`.
- Phase F, F-BLUEHOLE-GROTTO-690: define the east grotto's limestone overhang
  lip, spread varied-length stalactite clusters across its mouth and recessed
  gallery, and fade faint cool opening light toward the banded back wall.
  Share an authored east close pose between golden captures and visual QA so
  the lip, pendants and apron fit beyond the cockpit offset. Clarify the
  Journal's glacial dry-cave origin and roughly 40–50 m stalactite depth.
  Reason: close views lacked a readable grotto mouth and surrounding context.
  Browser gates passed in the orchestrator; golden comparison remains pending.
  Format the two planning logs flagged by the full-repo gate. Details in
  `plan/progress/F-BLUEHOLE-GROTTO-690.md`.
- Phase F, F-MONTEREY-CANYON-700: extend Monterey's inward-facing mudstone
  banks into steep canyon walls, add a descending local channel bend, and lower
  and offset the opening chase arm while retaining the global reset distance. Keep the ledge's wall bands and colonies,
  re-seat flank colonies on the larger faces, and give the distant bank
  collision. Reason: the opening read as a lone mound instead of a submarine
  canyon. The local bend is a reconstruction; survey data and science POIs
  retain their original locations.
- Phase F, F-BEEBE-MONTEREY: Beebe Vent Field opens with a shorter, lower chase
  arm (54 m, -16 m offset) so the sub fills the frame beside a lit smoker.
  Monterey wall boulders are now fractured, stretched, banded blocks and the
  wall sponges are roughened with more segments. Reason: the golden set showed
  a small sub on a dark seabed and a hexagonal boulder that read as fake. Other
  sites unchanged; instance counts unchanged.
- Phase F, F-VERIFY-530 follow-up: give credit links a single clickable box
  when the credits panel wraps or scrolls. Reason: the split inline `CC BY 4.0`
  label left its bounding-box centre over the paragraph, failing the link
  hit-test. Keep long link text within narrow panels and preserve the assertion.
- Phase F, F-VERIFY-530 expanded-sonar follow-up: fit the whole landscape
  sonar panel above the footer chip, shrinking its map while keeping range
  buttons at 44 px. Reason: its canvas-only height cap let the header push the
  expanded map over the credit control at both 100% and 150% UI scale.
- Phase F, F-TITANIC-SNOW-570 unit gate follow-up: build source-resolution
  seafloor mesh geometry in the Monterey wall-life test while retaining each
  tier's surveyed height sampler, detail octaves and full prop/apron geometry.
  Reason: unused seafloor subdivisions made the Ultra case exceed its existing
  5-second limit under full-suite load. Keep every colony count, clearance,
  apron intersection and planted-life assertion, and the original timeout.

- Phase F, F-TITANIC-SNOW-570 gate follow-up: wait for the asynchronously loaded
  fixture POI teleport and a valid scan candidate before the onboarding test
  saves its return pose. Check the candidate again after practising touch
  movement and restoring that pose. Reason: capturing the initial tile position
  left the held Scan out of range and stalled the touch-only photo flow.
  Preserve all existing action, layout, movement and completion assertions.

- Phase F, F-TITANIC-SNOW-570: reduce permanent marine snow to
  300/1,200/3,000/3,000 particles across Low/Medium/High/Ultra, with smaller
  sprites (0.08 m, 3 px cap), 0.24 alpha, gentler lamp flare, and radial lens/far
  fades. Reason: bright lower-frame flakes obscured Titanic hull detail against
  dark water. Thin and soften Titanic's seabed haze and hull rust motes through
  its existing site overrides. Keep GPU drift and the wreck lighting/sediment
  guard; Low remains one snow draw with no particle uploads. Deliberately update count/readability
  coverage. Golden Titanic 1–3 comparison is pending sandbox browser/localhost
  access; validation details: `plan/progress/F-TITANIC-SNOW-570.md`.
- Phase F, F-LOSTCITY-600: Lost City slopes and carbonate chimneys get broader,
  irregular beds in vertex colours, with gentle-slope coverage and restrained
  pale/cool contrast. Three small coral/anemone clusters reuse existing models
  at Poseidon's inactive base, rooted in the rendered apron and batched into
  two instanced draws. Ambient fill stays at 16; terrain geometry is unchanged.
  No cuts. Golden capture and rendered budget verification remain blocked by
  the local sandbox's preview/browser restrictions; see the progress report.

- Phase F, F-FIRSTMIN-620: fade the opening controls strip and animal hint after
  the first successful move/turn or 12 seconds, keeping Controls in Pause and
  recording control learning independently. Select a current objective before
  the first navigation update so touch HUDs immediately show what to do. Retain
  the existing scan/toast flow and Arcade defaults; add two-round, all-site
  desktop/touch capture coverage and fade checks. Browser capture is blocked by
  this environment's preview/Chromium permissions; findings and remaining checks
  are in `plan/progress/F-FIRSTMIN-620.md`. Reason: clear competing opening
  guidance while keeping the mission instruction visible.
- Phase F, F-BLUEHOLE-PITCH: Openings can now tilt the chase camera (`chaseOffsetY`, a per-site
  vertical arm offset); the Great Blue Hole opening uses it and sits 22 m below the ledge, so
  the first frame looks down across the open water with the whole sub, the ledge, the surface
  light and the wall instead of mostly wall. Other sites are unchanged. The west-alcove close
  golden shot is an authored pose off to the side and higher, so the stalactites no longer block
  the lens, and the alcove floor is a little lighter. Monterey wall fans now use a bubblegum,
  coral-red, orange and pale palette instead of near-white (instance colours only, no new draw
  calls). No cuts.
- Phase F, F-TOAST-550: move contextual hints from beneath the sonar into the
  top-centre scan-target stack on desktop. Wrapped target names push the toast
  down naturally; portrait touch hints reuse the completed tutorial row above
  the sticks and source credit. Keep the dismiss button and add overlap checks
  for both hero sites at five viewport sizes, including 150% touch UI. Reason:
  the animal hint crowded the left HUD column in the golden screenshots.
  Scope the target's width to its shared column so the separately imported
  ExploreNotice touch styles cannot leave the target and toast misaligned.
- Phase F, F-BEEBE-SEABED-560: gently lift Beebe's warm-grey sediment and exposed basalt,
  retain patch variation, and strengthen its existing warm vent light pools. Add patchy mineral
  crust to the three Beebe chimney bodies through existing vertex colours and bump textures,
  with no extra geometry or draws. Preserve depth lighting, fog, camera and plume code.
  Readability guards and golden-capture status: `plan/progress/F-BEEBE-SEABED-560.md`.
- Phase F, F-BUGHUNT-540: seat Monterey sponges and corals against the frontmost
  rendered rock triangles instead of smoothed vertex-normal offsets, which could
  bury or float colonies at terrace edges. Sample exposed seats directly to
  preserve tier counts on steep slopes; retain seabed and raised-apron clearance.
  Add independent raycast checks for attachment and lit-face placement on all
  four authored walls and quality tiers. Give the data-credit summary the shared
  keyboard focus ring, clarify current attribution docs and consolidate repeated
  vent-haze changelog notes. Findings: `plan/progress/F-BUGHUNT-540.md`.
- Phase F, F-HUD-ATTRIBUTION-450 (previously omitted): replace the always-visible
  multiline citation and touch source pill with a native expandable
  `Data: <source>` chip. Retain the exact tile citation in its panel, add GMRT
  source/DOI/licence links, and close credits with Escape before pausing.

- Phase F, F-BLUEHOLE-SPAWN: the Great Blue Hole Arcade opening now sits about 14 m below the
  ledge inside the hole (was level with it, over a bare rim), 205 m from the west alcove, so
  the banded wall, light shafts, the surface shoals and the alcove share the first frame.
  The wall gets stronger limestone strata and more carbonate showing on slopes; the alcove
  roofs are lighter and warmer instead of a dark silt-stained lid. Golden shots frame both
  alcoves from the hole's interior (new `great-blue-hole-east` set). No cuts; real site
  facts and prop positions are unchanged.

- Phase F, F-MONTEREY-WALL: Monterey Canyon wall now reads as layered rock. The canyon
  preset gets stronger bed-by-bed tone (pale resistant beds against darker weak ones,
  with an ochre tint), thin laminae, a shadow line under each ledge, dark erosion-gully
  runnels and fine grain, all in vertex colours, with no extra geometry or draw calls.
  Hunga Tonga and Challenger Deep walls are unchanged (`bedContrast` 1). Golden shots 2
  and 3 for sites with wall-life now aim at the densest sponge/coral patch from the
  face side (pose 3 at 26 m, not 15 m, to keep the camera clear of the fans); review
  screenshots only, no gameplay change.

- Phase F, F-FLOW-AUDIT-510: let Journal columns and site/count rows shrink
  and wrap without horizontal overflow; open Journal articles and repeated
  debriefs at their headings. Describe Journal unlocks as scans instead of
  visits so an unscanned current site does not claim it was never visited.
  Add fresh-player Home-to-debrief capture/regression coverage for all five
  heroes at desktop, touch landscape and touch portrait sizes; rendered audit
  remains pending browser-capable execution. No new HUD controls or caveats.
- Phase F, F-VERIFY-520 gate follow-up: wait for the asynchronously populated
  Daily card before checking title-menu scroll targets; cover delayed catalogue
  loading at 667×375 while retaining all size, overlap and hit-test assertions.
  Persist the 844×390 hero PNGs and diagnostics as files so the list reporter's
  run can be visually reviewed. Reason: late Daily insertion shifted controls
  during the title test, and inline attachments did not survive the gate run.
- Phase F, F-VERIFY-520: extend the Low-tier rendered budget guard to all five
  heroes, add Lost City/Beebe touch capture checks at 844×390 with lighting floors,
  and catch console errors in the performance benchmark and browser guards.
  Readability/integrity and static budgets pass; fresh screenshots and runtime
  performance/console verification remain blocked by sandbox browser/localhost
  restrictions. Results: `plan/progress/F-VERIFY-520.md`.
- Phase F, F-VERIFY-530: place expanded data credits in a free viewport slot
  around visible HUD panels and controls, with scrolling on crowded phones;
  recalculate on tutorial, scanner, toast and viewport changes. Reason: the
  merged right-anchored panel ran off the left edge in portrait and covered
  sonar/scan labels in landscape. Restore the portrait chip's 44 px tap target.
  Add geometry and desktop/touch 100%/150% credits regressions plus Titanic
  lighting/snow browser checks. Beebe's 150% regression is already active.
  Static gates pass; browser and fresh visual verification are blocked by
  sandbox localhost/Chromium restrictions (see `plan/progress/F-VERIFY-530.md`).
- Phase F, F-TOUCH-150: cap the playing HUD scale on short portrait touch
  viewports so enlarged UI keeps the tutorial and scanner clear of telemetry
  and sonar; show a small source-credit pill above touch controls while retaining
  the full attribution. Preserve menu scaling and saved preferences. Remove the
  Beebe 150% overlap fixme and check compact credits in the hero regression.
- Phase F, F-CI-TRIAGE-500: synchronize mission pose checks with Discovery state
  and motion checks with their original movement thresholds; keep fresh HUD tips
  active during layout audits and cover expiry and learned dismissal separately.
  Batch copy, touch-layout and focus measurements to reduce software-WebGL browser
  round trips, preserving every title, hit-target, focus and bounds assertion.
  Add a documented live hint-deadline debug handle; gameplay and touch visibility
  stay unchanged. Cached CI failures and validation limits are recorded in
  `plan/progress/F-CI-TRIAGE-500.md`.

- Phase F, F-BUGHUNT-18: Lost City's Arcade camera resets to its 50 m opening
  distance after wheel zoom, free look and view toggles; add a lateral chase
  offset so all three hull classes clear Poseidon's tower axis while preserving
  the original 10° approach heading and 50 m arm.
  Mission previews and Begin use the current saved mode, restoring the global
  arm for Realistic/Custom, surface, Daily and missing-content starts. Ignore
  chase resets during photo orbit to keep the camera and overlay in sync.
  Add camera-control, actual-slope/geometry and mode regressions, plus browser
  checks and screenshot capture at 1600×900 and 844×390. Browser comparisons
  await rendered camera frames and the loaded Daily card before measuring;
  existing facing, position and hit-target thresholds remain unchanged.
  No cuts.
- Phase F, F-VERIFY-480 / F-TOUCH-150 gate follow-up: make the extra hot-water haze an
  explicit sulfide-site override, enabled at Beebe. Reason: an undeclared,
  nonzero fallback added a third draw to every vent, violating the generic
  preset's two-draw budget. Declare and validate both haze controls, preserve
  Beebe's additive haze and keep the exact browser budget assertion.
- Phase F, F-VERIFY-480: restore Monterey wall-life rejection above the final
  talus surface and raised apron lip after merge resolution retained only the
  seabed check. Reason:
  exposed seabed anchors can still be buried in the rubble apron. Cover all four
  walls and quality tiers against the rendered apron while preserving colony
  counts; consolidate the repeated Changed heading and finish documentation's
  Bathyline naming, retaining repository URLs and save keys.
- Phase F, F-LOSTCITY-SURROUNDINGS: Lost City gets a cooler, banded grey-green slope with larger talus blocks and rubble, more ledges and flanges on the small carbonate towers, a less milky vent haze (lighter haze lift), and rooted corals (all sites) sit into the sediment with large heads at colony cores and small ones at the fringe.
- F-BEEBE-PLUME-VARIETY: black-smoker plumes now vary per vent (height, width, opacity, lean, deterministic from the orifice position), bend with height in a consistent ambient-current direction, gain a warm lit haze over each orifice and a small pale white-smoker wisp beside it; no extra per-vent draw calls (one additive haze draw per field).

- Phase F, F-BUGHUNT-17: seat Lost City's small carbonate chimneys on their
  terrain-conforming aprons without a second footprint snap (Beehive was buried
  by about 2.2 m); rebuild their terrain-relative geometry on replacement. Add a
  low-confidence, Recreation-tagged stalactite-gallery scan at Great Blue Hole's
  existing grotto so the scenic free-dive opening offers a nearby Journal unlock.
  Preserve the mapped atoll mission targets and factual gallery text. Add hero
  geometry, opening scan, Journal coverage and replacement regressions.
- Phase F, F-BUGHUNT-16: Free dive links clear the Daily seed so the selected
  tile stays a sandbox; Daily completion credits its starting UTC date even
  after midnight; disabled Arcade supplies cannot trigger a new emergency ascent.
  Reason: mode routing, streak and live-switch regressions. Arcade remains the
  default, and hull/site access changes still apply on the next dive. No cuts.
- Phase F, F-VERIFY-420: replace title/shell fixed sleeps with frame-counted
  observations and wait for the optional title loader's fallback warning before
  checking its outcome. Reason: wall time alone can sample an unprocessed frame
  under software-WebGL load. Clarified title renderer restoration, static redraws
  and embedded globe visibility in the architecture notes; runtime fill mutation
  confirms Titanic's readability floors fail without fill. No gameplay or visual
  changes; browser verification is blocked by sandbox localhost restrictions.
- Phase F, F-REBRAND-BATHYLINE: replace the letter-like draft with a survey point
  and nested bathymetric contours across the title, favicon, PWA icons and share
  image; provide light/dark SVG marks and wordmarks. Bathyline now shares one
  code-facing name constant, appears in the Journal and contributor credits,
  and retains the existing repository URLs and saved dives.
- Phase F, F-REBRAND-BATHYLINE: remove the repeated vehicle/lighting caveat from
  the title plate to keep the opening screen plain and focused on exploration.
- Phase F, F-REBRAND-BATHYLINE gate follow-up: Monterey wall sponges and coral
  now occupy exposed rock above the surrounding seabed and talus apron; buried
  candidate positions are resampled while retaining the existing colony counts.

- Great Blue Hole: the wall now shows limestone strata (shader rock banding via a new biome `strata` option, plus concentric shelves in the carve), four scooped wall alcoves, floor blocks and a second stalactite alcove (`karst-grotto-east`) on the south-east ledge; the grotto's apron and shelf tops are mottled tan and grey instead of flat cream, the terrain patch colours are less bright, and boulders scatter on the floor too (f-bluehole-wall).

- Monterey Canyon: two smaller flanking mudstone walls (east and west) frame the dive path so the north wall reads as a canyon, and the main wall now carries instanced sponges and cold-water coral fans on its lit face (f-monterey-canyon).
- Monterey Canyon polish: flank walls now face the dive path, the west flank sits ahead-left of the spawn, a distant fourth wall adds depth behind the gap, and wall sponges are smaller, darker and varied (vases, tall tubes, encrusting domes) instead of pale cups (f-monterey-polish).

- F-BEEBE-PLUMES: black-smoker smoke no longer reads as a smooth grey funnel. Prop smoke plumes (`smokePlume`) are now noise puffs with a dark dense core, ragged outline, drift growing with height and an orifice shimmer; the vent preset smoke gets height-dependent lobes, a per-puff radial bias and stronger meander so its edge is irregular (reason: director review, Beebe plumes).

- Phase F, F-BUGHUNT-15: compact short portrait HUD rows and separate the scan,
  tutorial and touch controls; bound expanded portrait sonar above its action
  buttons. Phone telemetry uses compact type to leave room for mission contacts.
  Short portrait tutorials omit their redundant title/dots and the minimap legend;
  the step count, instruction, 44 px buttons and expanded map remain available.
  Portrait map credit uses one ellipsized line (full text retained in the DOM and
  title), and the rotate tip yields to tutorial/contact panels; expanded sonar
  temporarily hides those panels. Reason: remove phone HUD/control collisions
  and keep the dive view uncluttered. Arcade gameplay defaults are unchanged.
- Phase F, F-LOSTCITY-READABLE: Arcade Lost City opens 38 m from Poseidon with
  a 50 m chase arm, including near-site missions, so the tower and nearby floor
  fill the opening view. Preserve the vent passes' +16 ambient fill and all
  Realistic tuning; add deterministic spawn, framing and ambient-floor checks
  on Low/Medium/High without screenshot brightness thresholds.

- Phase F, F-CI-MAIN-RED: preset shader checks explicitly select Medium so CI's
  Low preference does not suppress their asserted geometry; the crush-depth
  browser check samples frame-clock progress and waits for the ascent/debrief
  state, retaining its numeric and outcome assertions. No gameplay changes.
- Phase F, F-SHARE-IMAGE: add a reproducible 1200×630 Bathyline social preview,
  absolute GitHub Pages Open Graph/Twitter image metadata and worker precaching.
- Phase F, F-BUGHUNT-13: isolate title canvas target/exposure and restore renderer
  state after quit-to-home; refresh static frames after resize, DPR and tab restore,
  and cancel deferred title loading on teardown. Reduced-motion home stays idle
  between dirty events, including avoiding renderer state calls.
- Phase F, F-BUGHUNT-13: redirect focus from a rejected saved Continue to Dive
  sites; expand home globe pin hit areas to 48 px without changing the dots, and
  stop its renderer when the short-screen layout hides the selector preview.
- Phase F, F-BUGHUNT-13: precache title fonts, both marks and the Monterey tile at
  root/project bases; optional fetch failures preserve usable shell installation.
  Added unit regressions and root/project-base title acceptance browser tests; the
  motion audit matches the full Settings label and verifies both saved values.
- Phase F, F-BUGHUNT-14: short square viewports use the same title canvas
  composition as the home CSS, keeping the scene aligned with the left plate.

- Phase F, F-TITLE-G: refreshed shell/touch assertions for Bathyline menu order and
  globe-after-selection; added title canvas/budget, selector/focus, reduced-motion,
  modal, fallback, quit/Continue and mobile integration regressions, and documented
  the shared-renderer title architecture. Reason: protect the merged A–F behavior
  against stale globe-on-home assumptions. No visual tuning or application changes.
- Phase F, F-TITLE-G QA follow-up: corrected the Controls modal target, exact retained
  tier parameters on quit/Continue, and mobile region measurements within the whole-panel
  scroller; retained strict focus, bounds, nonoverlap and touch hit-target checks.
  Reason: the external full E2E run exposed three incorrect test assumptions.

- Phase F, F-BUGHUNT-12: title navigation lights stay steady in animated and
  reduced-motion scenes, including after quality changes.
- Phase F, F-BUGHUNT-12: downward title vehicle hover respects the title floor
  clearance when a ridge sets the starting height.
- Phase F, F-BUGHUNT-12: the title scene accepts resolved Ultra quality with
  the Medium+ snow and geometry budgets.
- Phase F, F-BUGHUNT-12: title drawing observes the 30 fps cap on update loops
  whose cadence previously exceeded it.
- Phase F, F-BUGHUNT-12: desktop title drawing sets its own viewport and
  scissor, restoring shared renderer state even when rendering fails.
- Phase F, F-BUGHUNT-12: title snow follows the current anchor before the first
  draw and immediately when terrain is replaced.
- Phase F, F-BUGHUNT-12: canceled, dragged and multi-finger camera gestures
  discard pending double taps, preventing unintended camera resets.
- Phase F, F-BUGHUNT-12: touch controls restore the canvas touch-action
  preference on teardown.
- Phase F, F-BUGHUNT-12: repeated touch-control teardown cannot clear input
  or layout state belonging to rebuilt controls.
- Phase F, F-BUGHUNT-12: empty legacy animal/photo subjects no longer grant
  a third survey star or its research reward.
- Phase F, F-TITLE-LOOK: polished the home backdrop. Low dutch camera looking NW along the
  Monterey channel so layered real ridges recede behind the hull; hull hovers about 4 m over the
  real seabed with a draped contact shadow (title clipping guard lowered from 12 m to 7 m, shot
  only); depth-graded teal-navy terrain colour (heights unchanged, no exaggeration), navy fog and
  sky gradient, lamps aimed at the sampled floor with volumetric-style beams, round marine snow.
  Reason: creative-director feedback that the shot read as a prototype.
- Phase F, F-TITLE-F: public identity is now Bathyline ("Explore the real deep."): HTML title,
  description, Open Graph and theme colour, manifest name/short name/description/colours, README
  prose and new `docs/title-scene.md`. Manifest id, scope, start_url, icons, package name, save keys,
  service worker and deployment base are unchanged. Reason: complete the title-scene rebrand.
- Phase F, F-TITLE-D: rebuilt the home layout as Bathyline (copy, wordmark with inline
  mark, Continue / Dive sites primary actions, Free dive, Daily, mode, then Journal /
  Settings / Controls / Upgrades in DOM order) in a dedicated `src/styles/home.css`
  with desktop, portrait and short-landscape plates, safe insets and 48 px targets;
  Back and Escape from Dive sites / Free dive now return focus to the originating
  button; first focus is Continue when enabled, else Dive sites.
- Phase F, F-TITLE-A: finalized the original Bathyline mark with a 16 px variant,
  replaced the sonar favicon/PWA icons for the title identity, and added licensed
  self-hosted DM Sans/Source Serif 4 weights with an unimported font stylesheet.
- Phase F, F-TITLE-BC-REVIEW: corrected title hull framing, hover clearance,
  navigation-strobe suppression and GPU diagnostics; added real-Monterey
  regressions and an opt-in screenshot harness. Browser visual review remains
  pending because this sandbox blocks Chromium and local servers.
- Phase F, F-BUGHUNT-11: `FULL_E2E=1 tools/codex-task.sh` opts into full
  browser feedback and package screenshots; task summaries retain the selected
  e2e mode. Resume instructions require explicit full gates before release pushes.
- Phase F, F-COSMETICS: add eight hull paints and two lens trims earned from
  stars, hero-site ratings, secrets and Daily streaks, with saved touch-friendly
  workshop choices; appearance rewards preserve gameplay and Arcade depth access.
- Phase F, F-TITLE-B/C: added the (not yet wired) Bathyline title scene
  modules: `src/render/title/TitleTerrain.ts` crops a 2,400 m real GMRT
  Monterey Canyon square, and `TitleScene.ts` composes the research sub, lamps,
  fog and marine snow with tier budgets and reduced-motion support. They do not
  affect the app until the F-TITLE-E bridge lands.
- Phase F, F-BUGHUNT-8: touch disposal clears the active input flag, and
  interrupted gestures discard pending double taps so the camera cannot reset
  across focus, layout, desktop, pause or photo transitions. Global listener
  teardown and rebuilt controls now have regression coverage. Daily cards hide
  and clear their launch action when the selected mode has no accessible
  downloaded sites, then restore correctly when access returns.

- Phase F, F-CI-SPLIT: routine local gates schedule the existing browser smoke
  spec and project-base check alongside every static gate, avoiding repeated
  full browser sweeps during concurrent tasks. `--full-e2e` restores the full
  local suite; CI defaults to full discovery and retains all 16 shards. No
  existing tests, assertions, retries or per-test limits are removed or reduced.
- Phase F, F-TITLE-RESEARCH: added the provisional Bathyline title-scene spec,
  desktop/phone layouts, real-terrain backdrop and owned implementation packages,
  plus an unreferenced original SVG mark draft. Application names and behaviour
  remain unchanged; this is the research handoff for the title redesign.
- Phase F, F-BUGHUNT-10: best stars persist for every supported content ID,
  including uppercase letters, underscores and names matching object properties.
- Phase F, F-BUGHUNT-10: progress migration recovers missing or damaged best-star
  summaries from saved rating reward tokens without awarding duplicate RP.
- Phase F, F-BUGHUNT-10: legacy completed surveys count animal scans toward the
  three-star bonus at their own site, matching current-dive rating rules.
- Phase F, F-LOSTCITY-MIP-VERIFY: add a reproducible before/after terrain shader
  capture and luminance report for all five hero sites on High, Medium and Low;
  visual sign-off remains pending because this sandbox cannot run a browser.
- Phase F, F-BUGHUNT-9 follow-up: compact landscape sonar bounds tall tile
  canvases above the stick with an 8 px gap at 667×375, preserving map aspect
  and 44 px zoom targets at 80%, 100% and 150% UI scales.
- Phase F, F-BUGHUNT-9: late audio visibility suspend/resume completions now
  reconcile with the current pause/hidden state, keeping the clock frozen in
  hidden tabs and restoring playback on return, including saved mute.
- Phase F, F-BUGHUNT-9: online navigation preserves the installed offline HTML
  and its precached chunks while a newer deployment's worker is still installing.
- Phase F, F-BUGHUNT-9: new deployment caches reload mutable assets from the
  network instead of copying stale files from the browser's HTTP cache.
- Phase F, F-BUGHUNT-9: tile-index requests with query parameters retain catalog
  revalidation, and catalog refreshes bypass stale HTTP-cache responses.
- Phase F, F-BUGHUNT-9: narrow landscape tutorial cards stack text and buttons
  with scan-panel clearance at 667×375; redundant progress dots are hidden there
  so the step count and instructions have room.
- Phase F, F-BUGHUNT-9: expanded landscape sonar reserves the touch buttons
  and Pause slot at both 667×375 and 844×390.
- Phase F, F-LOSTCITY-4: the seabed albedo no longer aliases into a regular
  houndstooth/checker on distant and grazing slopes (most visible at Lost City).
  `terrain.frag.glsl` applies a distance-driven mip bias (0 within 3 m, +3 mips
  by 40 m) to the albedo fetches; no extra texture fetch, so the Low tier gets it
  too. Near-field detail is unchanged.
- Phase F, F-CI-CHECK: CI distributes e2e tests across 16 single-worker runners,
  runs static and project-base gates separately, and bounds jobs below 25 minutes.
  Browser installation and suites have explicit budgets; final test failures
  cancel remaining shard work. Every existing gate and assertion is retained.
- Phase F, F-TOUCH-AUDIT: phone sonar range buttons retain 44 px touch targets;
  expanded landscape sonar stays within the screen. Portrait mission telemetry
  and tutorial/scan panels keep clearer spacing, and enlarged landscape touch
  controls stay in their reserved column. The landscape home menu uses a full
  height scroll column for Daily and Advanced; Journal spoiler and inline-link
  targets are touch friendly. Scan prompts name SCAN and Pause → Journal on touch.
  Portrait touch omits numeric heading and secondary mission navigation/progress
  rows to keep the active objective and telemetry separate; sonar retains its
  heading marker and Pause retains the full objective list.
- Phase F, F-TOUCH-AUDIT: virtual stick, ballast, Scan and Boost release on focus
  loss, hidden tabs and resize/rotation. Multiple fingers holding Scan or Boost
  keep the action engaged until the last finger releases. Regression coverage
  checks real control listeners and phone layouts at 390×844 and 844×390.
- Phase F, F-BUGHUNT-6: Daily dive selection respects the saved Arcade,
  Realistic or Custom access policy at boot and refreshes immediately when the
  mode changes. Daily primary rewards share the dated debrief reward key,
  preventing a duplicate payout and leaving ordinary mission rewards available.
- Phase F, F-AUDIO-AUDIT follow-up: removed a copied absolute nested
  `node_modules` symlink that split Playwright's CLI and ESM test imports across
  two dependency trees. Full-suite and project-base test discovery now load one
  Playwright instance; all browser assertions remain unchanged.

- Phase F, F-AUDIO-AUDIT: audio now unlocks on the first paused touch, stays
  silent while paused or hidden, cancels stale sonar echoes and suppresses
  blocked cues. Complete cue and loop graphs disconnect on end or disposal;
  compression and a final output ceiling protect stacked effects. Regression
  coverage checks lifecycle races, repeated mode changes and input-only saved
  volume updates.
- Phase F, F-MOBILE-AUDIT: dynamic resolution respects fractional DPR ceilings
  and floors. Rotation releases held touch gestures and clears the portrait hint;
  compact HUD columns and portrait cards account for both safe-area side insets.
- Phase F, F-MOBILE-AUDIT: offline workers require a complete shell before
  replacing the previous installation, await cache writes and background index
  refreshes, tolerate quota failures and isolate versioned caches by deployment
  base. Mutable mission/landmark files refresh with deployment content; downloaded
  tiles retain their existing cache. Worker, shell and mutable asset edits change
  the cache version. Added regression tests for these paths and manifest base URLs.
- Phase F, F-BUGHUNT-7: active objective titles wrap in the HUD, including long
  species names in the narrow phone stack; OPTIONAL labels retain their space.
  Added all-site scan-to-Journal checks and browser copy/overflow coverage at
  390×844 and desktop, including 150% UI scale.

- Phase F, F-LOSTCITY-3: the Poseidon talus apron is no longer a flat oval. It has a ragged noise-driven outline, feathers flush into the seabed, fades into the sediment colour and carries scattered carbonate blocks (not on the low tier). Lost City also gets a little more ambient fill and a lifted distance haze (new opt-in vent params `hazeScale`, `hazeLift`) so the far ridge softens instead of cutting out black.

- Phase F, F-DAILY-TOUCH: Daily dive, mission selection and home transitions
  retain `?touch=1` alongside the graphics tier so game reboots keep the touch
  layout. Hardware detection, touch input and forced touch mode now save and
  restore the existing touch-seen flag; mouse and keyboard still switch the
  current session back to desktop controls.
- Phase F, F-BUGHUNT-5: gamepad camera, photo, sonar, lights and sim-speed
  toggles fire once per press. Discovery counters saturate at the safe integer
  limit so damaged saves cannot overflow into null on reload. Tile loading
  rejects invalid grid geometry, geographic bounds, depth extrema and nonfinite
  height samples before meshing; invalid optional quantised data still falls
  back to the canonical heightmap.
- Phase F, F-COPY-AUDIT: shortened all-site mission objectives, route hints,
  contextual tips and Journal prompts. Consolidated recreation explanations in
  the Journal front page and retained Recreation tags, reconstruction flags,
  source lists and factual measurements. Removed the duplicate scan-target hint
  because the scan panel already names the target and shows the scan control.
- Phase F, F-COPY-AUDIT: content validation rejects “illustrative” and
  “reconstructed” in objective titles and hints, regardless of case; provenance
  metadata remains allowed. Added regression checks and updated existing browser
  assertions for the revised copy and hint behavior.
- Phase F, F-COPY-AUDIT follow-up: the hint persistence browser test now uses
  Challenger Deep's naturally near-rated Class C dive. Titanic is well below its
  hull hint threshold. Added explicit hull/rating/safety preconditions and isolated
  unrelated hints while retaining all visibility, dismissal and persistence checks.

- Phase F, F-SAVE-SOAK: settings and key bindings recover intact legacy copies
  when current localStorage entries are empty, truncated or corrupt. Explicit v0
  settings and bare v0 discovery maps retain their saved choices and discoveries;
  malformed discovery records and non-finite scan counts are sanitized. Future
  binding schemas are protected from session edits and resets.
- Phase F, F-SAVE-SOAK: `__game.perf` now exposes scene object, geometry and texture
  counts. A headless ten-cycle dive/mode/restart/reload soak checks persistence,
  console errors and stable scene/resource counts, with ten additional restarts
  in each live scene. Unit coverage loads every supported historical save shape,
  exercises damaged storage recovery and verifies collection isolation and future
  schema preservation.

- Phase F, F-LOSTCITY-2: Lost City's seabed and slope now read outside the headlight pool
  (paler grey-carbonate sediment with low contrast, less orange staining, ambient fill 8
  to 12), and seven unnamed carbonate spires (24-52 m) stand behind Poseidon so the ridge
  reads as a field. Lost City only; other sites' light and terrain are unchanged.
- Phase F, F-TITANIC-2: Titanic's free dive now opens broadside to the bow with the
  chase camera pulled in to 70 m (new optional `chaseRadius` on composed openings), so
  the rails, portholes and plating read and the sub no longer hides the mid-hull; the
  bed is one uniform pale ooze (no pale blotches on the low tier), ambient fill and rust
  motes retuned. The Great Blue Hole gains a pale halocline haze at about 90 m inside the
  hole (reef preset keys `haloclineDepthM`, `haloclineLat`, `haloclineLon`, ...) and
  lighter hole walls; the low tier gets a single-layer haze so the interior is no longer
  a black pit. Nothing is darker than before.
- Phase F, F-BUGHUNT-3-FIXES: hull and mission access changes now take effect
  when the next dive loads, keeping mode edits safe during a briefing, deep
  dive or ROV deployment. Locked Realistic deep-site links start within the
  fitted hull's rating before optional props load. Daily Low light also keeps
  ROV lamps dim after settings edits and research purchases.

- Phase F, F-HERO-BLUEHOLE: the Great Blue Hole free dive now opens over the hole
  itself. The sinkhole (about 320 m across, 125 m deep, a ledge near 40 m) is carved
  into the terrain at its reported position because the survey grid cannot resolve it
  (tagged reconstruction in the grotto prop's Journal note). The seabed is pale
  sand rather than brown, deep surfaces darken to blue, light shafts reach deeper,
  the stalactite alcove sits on the ledge as a larger, lighter limestone overhang
  (no longer a dark curtain), and the blue tang and grunt schools are smaller and
  brighter.
- Phase F, F-HERO-MONTEREY: the Monterey Canyon free-dive opening now starts about
  12 m off a larger (140 m wide, 64 m high) bedded canyon wall, face-on, instead of
  100 m away in near-black water. A teal ambient fill (canyon preset `ambientFill`),
  a faint self-lit lift on the wall and rubble, lighter mudstone, a smaller talus
  apron, softer sediment, more sea pens, sponges and whip corals, fainter turbidity
  puffs and half the marine snow keep the wall and floor readable on every tier.

- Phase F, F-ARCADE-ACCESS: Arcade opens every site immediately and automatically
  fits its depth-rated hull and matching vehicle. Near-site Arcade missions use
  the existing authored hero approaches, so a fresh Titanic dive begins beside
  the wreck at seabed depth. Hull research requirements and locks now apply only
  to Realistic, keeping depth progression as an optional challenge. Custom mode
  also leaves site access open; upgrades, research rewards and stars are preserved.

- Phase F, F2-MODES follow-up: fixed a CSS cascade conflict that kept Advanced
  options visible when collapsed on home, briefing and Settings screens.

- Phase F, F2-MODES: Custom moves out of the three-way mode control into a
  collapsed Advanced disclosure. Arcade remains the default; Realistic is the
  other segment. Editing an advanced option shows a small Custom tag, and
  selecting either preset restores every option. Existing Custom saves keep
  their settings. New controls use 44 px touch targets and native keyboard input.
- Phase F, F-HUD-LAYOUT: the dive HUD no longer stacks on the submarine. The
  tutorial card (and hint chip) moved to the left column under the sonar; the
  scan-target panel moved from the bottom centre, where the chase camera keeps
  the sub, to the top centre; the controls hint bar stays bottom-left. On
  phone landscape the sonar is smaller, the card and scan panel share a
  top-centre column, objectives show only the current step, readouts drop the
  heading row, and the map credit moves into the strip between stick and
  buttons. The controls hint bar now hides once move, turn and rise/sink have
  each been used, and only shows for the first three dives; Help (Pause >
  Controls) still has everything. Portrait phones are unchanged (the game
  already asks players to rotate). Reason: owner playtest and director's brief
  priority 4. New `src/styles/hud-layout.css`; e2e `f-hud-layout.spec.ts`
  asserts no overlaps at 1600x900, 1280x720, 844x390 touch and 1024x768 touch.
- Phase F, F-GEO-SCARP: the wall hero pieces at Challenger Deep, Monterey Canyon,
  Hunga Tonga and the Great Blue Hole are rebuilt so they no longer read as
  extruded slabs. Each wall now curves in plan and tapers out under the seabed at
  its ends. Hunga is an arcuate, jointed wall of dipping tuff beds; Monterey has
  an S-bend with an undercut base and receding terraces, rubble on the outer bend
  and a clear sandy passage on the inner one; Challenger is a crescentic slump
  scarp with benches and large displaced blocks; the Blue Hole alcove has a
  curved wall, a scalloped shelf and clustered fluted stalactites. A graded
  rubble apron with a lobed rim, sunk into the seabed, replaces the hard toe, and
  every boulder is seated on that apron's final surface. Rock texture is now
  world-scale along the face, with bed-by-bed tones, instead of stretched
  vertical projection; boulders are angular, darker underneath and tinted to
  match the wall. The Blue Hole alcove keeps only a few sponges on the upper face
  and none on its floor. Prop ids, sizes and placements are unchanged.

- Phase F, F-CONTENT-FIX: Lost City now releases clear-flow shimmer, with smoke
  and warm glow disabled. Poseidon's composite footprint follows the published
  roughly 100 m width; field area and carbonate-age text now follow the research.
- Lighthouse Reef leads the Great Blue Hole dive's atoll route; Hunga consistently
  presents the historical landscape before January 2022. Its volcanic slope hero
  now shares the scan marker, and Inferno sits about 10 m from Mushroom at ASHES.
- Bismarck's briefing reports the current terrain route depth, while the Journal
  preserves the real wreck depth and explains the unresolved mapping gap. Its bow
  remains attached and its stern is described as missing. Beebe field naming and
  fluid pressure, Endurance tonnage, Challenger depth and monument boundary,
  white coral colour and wreck memorial text are corrected; deeper-route hints no longer call the twilight zone fully dark.

- F2-EXPLORE follow-up: Journal navigation keeps the page the player selects
  while content finishes loading. Sample confirmations now say “Stowed for this
  dive”; compact touch scan panels clear the movement and Scan controls.
  No features or objectives were cut.
- Phase F, F-VISUAL-FIXES: narrower, softer headlights and a weaker nearby fill
  preserve material colour and seabed gradients. Exposure and bloom are lower;
  marine snow is smaller. Realistic lights keep a faint local fill for the hull.
  Beam haze follows the length of lit water through the view, replacing the
  bright faceted shells so they no longer dominate a dive's opening.
- F-VISUAL-FIXES follow-up: restored the ROV's broad working-light pool after
  the close submarine lighting changes dimmed it. Submarine lamps now retain
  more light at navigation distance, helping opening heroes stand out while
  preserving the softer beams and close-range colour tuning.
- The underwater camera reserves 2 m below the surface and retracts its chase
  arm near shallow water or a reef, while retaining terrain clearance. Photo
  orbit from chase starts at the current camera position, including a retracted arm.
  No site models, terrain, controls or HUD features were cut.

- Phase F, F2-PROGRESS: hull selection now follows site depth and unlocked research,
  rather than giving every deep free dive an unrestricted hull. Shared links to a
  locked mission open a rated free dive with a dismissible requirement notice.
  The fitted class chooses the matching existing vehicle and briefing rating.
- Boost now uses an eight-second reserve that recharges while released; upgrades
  extend it by 20% per level. This replaces unlimited held boost so boost research
  has a useful effect in Arcade as well as improving battery endurance in Realistic.

- Phase F, F1-FIXES: **wave-1 audit fixes.** Wall colliders (scarps, canyon ledge,
  stalactite alcove) now follow the deformed mesh: overlapping x segments (no
  gaps), end heights capped to the pinched crest, real front and back extents;
  the far-LOD alcove impostor keeps the whole wall. Post-FX toggling no longer
  changes exposure; custom shaders (water, marine snow, beams, wash, plumes,
  smoke) finish with Three's tone-mapping and colour-space chunks so direct
  rendering matches the post path. The additive headlight beam no longer
  multiplies alpha twice (`headlightConeOpacity` 0.05 to 0.012 to keep the
  brightness). Lost City's main edifice is 60 m total relief (was about 70 m).
  Bismarck shows four overturned turrets (was two inverted, one on its side, one
  upright). ASHES hero stacks are about 4 m (was 9 m), matching the field.
  Beebe's hero is recorded as a flank fragment of the roughly 80 m by 50 m
  mound; the full mound is deferred (it would bury the neighbouring chimneys).
  Smoker culling bounds now include the smoke; Journal entries without a linked
  POI show the Recreation tag when the guide entry is flagged.

- Phase F, F1-TERRAIN: the old depth-ramp vertex-colour seabed and its
  height/slope colour ramp are replaced by the biome material (config
  `colorForDepth`/ramp inputs removed from the material); reason: PBR realism.
- F1-OCEAN: the **caustic projector** now uses a two-layer animated Voronoi web.
  The old interference formula was missing its domain offset and rendered an
  almost flat texture, so shallow caustics were effectively invisible. The
  footprint shrank from 900 m to 320 m (finer web) and the intensity rose from
  1.1 to 3.6. The headlight cone shader was also drawing nothing (its along-beam
  coordinate had the wrong sign); it is rebuilt.
- F1-OCEAN: tiers gained `bloomLevels`, `rayOctaves`, `msaa` and `beamDetail`;
  `low` now runs a plain beam cone and 600 marine-snow points (was none), and
  medium turns god rays on. The sea surface is drawn to 160 m (was 100 m) so the
  window fades out rather than popping, and it is a flat quad shaded per
  fragment (the 96-segment vertex swell aliased against a 22 m wavelength).
- Phase F, F1-GEO: `poseidon-tower` (Lost City) and `beebe-chimney-1` are now
  hand-built vent set pieces instead of plain chimney columns; they stay
  `procedural:chimney` with a `feature`, so the vent preset still smokes them. Blake
  Plateau keeps its two boulder stand-ins beside the new coral mound. The Hudson
  Canyon `props.json` note that no coral model exists was removed (one now does).

- F1-VEHICLES: the ROV fill light moved from 3.6 m to about 9 m from the float (intensity x3) and vehicle materials gained a highlight shoulder, because pale livery inside the boat's own headlight beams clipped to flat white. The old single-mesh hull and ROV models are replaced, not kept as an option.
- Phase F, F0-CORE: **`main.ts` split into systems** (`src/app/`). There is one
  file per system under `src/app/systems/`, each with init, per-frame stage
  hooks and dispose. The ordered registration list lives in
  `src/app/systems.ts`, the frame loop in `src/app/loop.ts` and boot in
  `src/app/boot.ts`. Behaviour, frame order, listener order and the
  `window.__game` contract are unchanged (new keys only).
- Phase F, F0-CORE: **`styles.css` split** into per-module files under
  `src/styles/`, imported by `src/styles.css` in the original cascade order. No
  selector changed.
- Phase F, F0-CORE: **`Config.ts` split**. Per-domain types and defaults now
  live in `src/core/config/*.ts`, and the `GameConfig` contract lives in
  `src/core/config/types.ts`. `src/core/Config.ts` stays the import path and
  still exports `makeConfig`. Default values are unchanged.
- Phase F, F0-CORE: **procedural prop builders split** into
  `src/world/props/builders/` (`wrecks`, `debris`, `vents`, `reefs`, `geology`,
  `generic`, `shared`), with a kind → builder registry.
  `src/world/props/Procedural.ts` re-exports them for compatibility.
- Phase F, F0-CORE: saved settings accept `auto` and `ultra` for the graphics
  tier. Existing `low`, `medium` and `high` saves are kept as they are. The
  default stays `medium`, so a fresh install looks the same as before.

### Removed

- **S-hud:** the permanent sonar legend (Sub, Objective, Contact, Scanned) is gone on desktop; touch already hid it. Reason: the map markers are self-explanatory and the caption block added height to every map.
- **1496 (S-rov):** removed the deployable ROV, tether, controls, telemetry, hints, camera/lighting branches, audio winch and scan-radius rewriting. Known binding and onboarding saves drop retired fields while retaining remaps and tutorial progress. Reason: owner decision 2026-10-12; meaningful ROV exploration needs more scene detail than the current scope supports.

- **1393 f-events-reform:** removed the marine-snow event, caption and fallback scheduling because permanent marine snow already supplies the same ambient visual. Sites with no remaining event habitat stay quiet.
- **1393 f-events-reform:** removed the particle-plume event at Lost City: the repo's sourced research describes clear vent flow, which a billowing particle column would misrepresent; the allowed rendering budget does not provide a separate readable clear-flow effect.

- **F-1110:** cut unsupported Monterey shelf-break identification, Blue Hole
  stalactite depth restriction, Lost City sampling-coordinate attribution, and
  Titanic’s precise debris footprints, remnant lengths/burial, boiler-cluster
  assignment, plaque disappearance/footprint, channel-origin attribution and
  secondary-only exhibit details. Replace Big Piece short-ton assumptions with
  the recovering operator’s 17-ton description and broad UNESCO-protection
  wording with NOAA’s US–UK agreement/in situ policy. Retain all scan targets.
  Reason: primary evidence does not establish those precise claims.

- Phase F, F-PHONE-HUD-890: remove the phone sonar legend, tutorial heading/dots
  and second Skip action; hide collapsed sonar zoom controls until expansion.
  Reason: these rows consumed the first-minute scene and repeated guidance.
- Phase F, F-INTEGRATE-660: drop F-BUGHUNT-590 after its Realistic Blue Hole
  Surface telemetry still overlapped the ballast slider after a real fix
  attempt. Restore its changed paths from merge `78ab30e`'s first parent,
  remove its added specs/report and roll back the unsuccessful landscape
  integration attempt. Retain the unrelated portrait and hint fixes and all
  six other packages. Reason: the integration task explicitly requires dropping
  590 if its changes still fail after a fix attempt; the collision remains
  unresolved. Details: `plan/progress/F-INTEGRATE-660.md`.
- Phase F, F-BUGHUNT-540: delete dead HUD help/link selectors, stale attribution
  wrapper opacity/background rules from the former pill, and superseded centred
  objectives declarations. Reason: the retired UI left unused styles and duplicate
  declarations that obscured the active cascade.

- Phase F, F2-MODES: retired Gentle from new current choices to keep Off,
  Realistic and Exaggerated clear. Existing Gentle saves still load and run.
  Merged the briefing's separate More options panel into the shared Advanced
  panel so home, briefing and Settings expose the same choices.

- Phase F, F-CONTENT-FIX: cut the enclosed Blue Hole shaft/chemocline promise and
  post-2022 Hunga ash/collapse staging from the current art brief because the
  shipped routes show outer atoll slopes and the earlier volcanic landscape.
  Removed the stale date-specific Axial eruption forecast and repeated game-wide
  claims that sample collection does not exist; wreck interaction remains an
  observation and photography survey.

### Added

- Phase F, F-ARCADE-ACCESS: a golden-shot tool captures the five hero sites at
  high quality in fresh profiles, with spawn, 40 m approach and 15 m detail
  views, a contact sheet and a pose manifest for visual review.

- Phase F, F2-MODES: a Daily dive card with a UTC-seeded unlocked site, a varied
  approach and survey goals, Calm water / Strong currents / Low light conditions,
  best stars today and a completion streak. Daily ratings use the existing
  progress save; streaks use `subexplorer.daily.v1`. Exaggerated currents amplify
  the existing ocean field for the sub and ROV. Mission briefings now also offer
  Free dive, opening the existing sandbox without mission objectives.

- Phase F, F3-ONBOARD: a short first-dive tutorial (move and turn, rise and sink,
  headlights, scan a target, photo or Journal). Each step advances when you do
  it, never pauses play, and Skip tutorial is always on screen. One-line hints
  appear once each for low battery, nearing the hull rating, a scannable target,
  a nearby creature and the ROV, at most one every 20 seconds, and can be
  dismissed. A Controls guide in Pause and a Device layout button in Settings
  show the layout for the keyboard, gamepad or touch you last used, with 44 px
  buttons. The bottom tip strip now follows the active device (hidden on touch,
  where the on-screen buttons are the tips).
- Phase F, F2-EXPLORE: three hidden discoveries and two sample spots at every
  site. Nearby sonar picks up faint unidentified contacts; holding Scan reveals
  a secret and its Journal entry, tagged once as a Game addition. Secrets never
  appear as mission objectives or waypoints.
- Local sample collection with the scan control, animated manipulators and a
  small sediment effect on every graphics tier. The collection resets each dive
  and appears alongside the per-site secrets count in both debrief variants.
- Rare, short vent surges, canyon silt puffs, marine-snow bursts and whales passing
  above shallow canyon water. Events have a quiet cooldown, a soft sensor cue and
  a brief caption. Watching one earns research; hidden discoveries and samples
  also award research once per subject.

- Phase F, F-VISUAL-FIXES: authored free-dive approaches for all thirteen sites,
  facing the wreck, reef, chimney field or landscape route. Challenger keeps
  its quiet floor and faces the small sampling marker. Openings check terrain,
  hull rating and prop clearance, including the chase camera.

- Phase F, F2-PROGRESS: research points from first discoveries, objective scans,
  species, photographs of new subjects, primary completion and best dive ratings.
  Existing discovery and photo saves receive credit automatically. Research stays
  separate from settings, and repeat scans do not generate more points.
- A Research workshop on Home and Pause: ten upgrades across lights, sonar,
  power and propulsion, with two or three levels, clear effects and 44 px buttons.
  Purchases apply immediately and carry into future dives and gameplay modes.
- Best dive ratings on mission cards and a stars-and-RP section in the debrief:
  primaries earn one star, every secondary earns two, and a subject photograph or
  species scan completes the third-star goal. Returning dives can improve a rating.
- Hull research unlocks: Class A starts at 1,000 m, Class B unlocks at 300 lifetime
  RP (6,500 m), and Class C at 900 RP (11,000 m). Spending RP keeps unlock progress.
  Four shallow missions are open from the start; deeper cards and globe pins show
  their requirements. Free dive remains open on every survey within your hull rating.

- Phase F, F3-AUDIO: a gentle adaptive ambient score across five depth bands,
  discovery swells and tension near the hull rating; separate saved Music,
  Sound effects and Master volume sliders plus Mute. Scan hum, ROV tether winch,
  camera shutter, depth-driven hull creaks, nearby spatial vent/wreck ambience,
  reef shrimp crackle and NOAA humpback calls add captioned sound to dives.
  Manipulator servos follow scan-arm deployment and retraction.
  Reduce motion softens score changes. No features were cut.

- Phase F, F2-LIFE: **marine life** (`src/world/life/`). Instanced, steering-driven
  animals in eight movement archetypes (schools, swarms, drifters, cruisers,
  hoverers, crawlers, sessile, jetters) with vertex animation, reactions to the sub
  and its lights, and bioluminescent flashes. About 30 procedural species follow
  `docs/research/species.md`, with per-site and per-depth spawn tables
  (`data/life/life.json`) and one rare encounter per site. Draw calls stay inside
  the tier budget (5 on low, up to 12 on high). Animals are scannable (a first scan
  adds a Journal wildlife entry and never touches objectives) and photo mode names
  the animal in frame. `preview/life.html` shows a species lineup. `?life=0` turns
  the layer off; `?lifeSeed=` fixes the spawns.
- Phase F, F1-TOUCH: **full touch play and a PWA install** (`src/ui/TouchControls.ts`,
  `src/core/Touch.ts`, `src/styles/touch.css`, `public/sw.js`). A left stick
  (thrust and turn), a right rise/sink slider, Scan (hold), Boost (hold), Lights,
  Sonar, Photo and Pause buttons, drag to look, pinch to zoom (the map while the
  sonar is expanded) and double-tap to reset the camera. They show while touch is
  the primary input and follow the last input used. Menus get 44 px targets on
  coarse pointers and mouse-only settings hide. A web manifest, icons and a
  service worker (network-first shell, cache-first tiles and assets, versioned per
  build, production and non-automated pages only) make it installable and
  playable offline for visited sites.
- Phase F, F1-OCEAN: **the water column, lit like a documentary** (`src/render/`,
  `src/shaders/underwater.ts`, `src/world/Water.ts`). The post stack now has a
  depth-aware composite: bloom (one quarter-resolution level on medium, plus an
  eighth-resolution level on high and ultra), light scattering that follows the
  view direction (brighter looking up, darker looking down, weighted by the fog
  fraction from a depth texture), god-ray shafts near the surface, chromatic
  fringing, warm sunlit highlights over blue-green shadows, a highlight shoulder
  so lamp pools keep detail, a readability floor that stops shadows going black,
  and a little dither. High and ultra render the scene with 4x MSAA. The sea
  surface follows the optics: Snell's window with a rippled bright rim and sun
  glint from below, total internal reflection outside it, a Fresnel and sun
  glint surface from above. Headlight beams are shaded by how squarely the eye
  looks through them, drift with dust streaks, and grow denser in dark,
  particle-laden water. Marine snow has a size spread, soft sprites and flares
  inside the lamps. Low tier keeps a plain low-segment beam, a light snow field,
  the Snell lid, and the band exposure, with no post pass.
- Phase F, F1-TERRAIN: **PBR triplanar seabed** (`TerrainMaterial.ts`,
  `shaders/terrain.*.glsl`, five CC0 sets in `public/assets/terrain/`). Per-site
  biome palettes (`TerrainBiome.ts`, from docs/research/sites.md) pick the soft,
  patch and hard-substrate sets; slope/cavity blending, near-field detail
  normals, current ripples, bioturbation and cavity darkening. Tier-scaled
  instanced scatter (`src/world/scatter/`: boulders, dropstones, pillow lava,
  coral rubble, sponges, sea pens, whips, mounds) streamed around the camera.
  Low tier: fewer texture layers, no near-field detail, reduced scatter range.
- Phase F, F1-GEO: **geology and biology set pieces** (`src/world/props/geo/`,
  new prop kind `procedural:geo` and props.json `feature`). A black-smoker mound
  (Axial ASHES; Beebe, with shrimp swarms) with tubeworm clumps, bacterial mats
  and animated smoke plumes; the Poseidon carbonate tower at Lost City (fluted
  spires, flanges, talus skirt); Lophelia coral mounds with instanced branching
  colonies and vase sponges (Blake Plateau, Hudson Canyon); a drowned karst
  alcove with fluted stalactites and sponges on the Lighthouse Reef drop-off; a
  pillow-lava heap with iron mats at Kamaehuakanaloa; and extruded scarps with
  strata, gullies and boulder aprons for the Hunga Tonga caldera wall, the
  Monterey Canyon wall and the Challenger Deep north wall. Existing chimneys gain
  a flowstone or cracked-rock detail texture. Every piece is procedural (canvas
  textures, no third-party assets), has compound colliders and scales with the
  quality tier (colony and plume counts, mesh density, texture size, bump map).
  Plumes animate entirely in the vertex shader. Dev preview: `/preview/geo.html`.
- Phase F, F1-WRECKS: **hand-built wrecks** (`src/world/props/wrecks/`). Titanic
  bow and stern, Bismarck and Endurance are now lofted hulls with decks, deck
  houses, funnels, turrets, masts, rigging, rusticle curtains, sessile growth and
  procedural plate/rust textures, replacing the plain hull block. Debris fields
  (boilers, Titanic field, Bismarck turrets and landslide, Endurance rigging) use
  instanced scatter kits. Detail scales with the quality tier (growth, railings,
  openings, texture size, normal maps, LOD distances). Each wreck has an
  `interior-entry` anchor for later interior work. Hulls use compound colliders so
  the sub can drop between deck houses. Dev preview: `/preview/wrecks.html`.
- Phase F, F1-VEHICLES: **procedural vehicle kit** (`src/vehicles/`). The hero
  sub is now a detailed deep-submergence vehicle in three distinct hull
  classes (A coastal, B deep ocean, C full ocean depth; chosen by the fitted
  hull): pressure-sphere viewport, syntactic-foam fairings, thrusters with
  animated props, strobes, manipulator arms, sled, decals and bubbles. The ROV
  is a detailed work-class vehicle with a sagging tether that straightens at the
  limit. First person looks out through a cockpit viewport frame that is
  never dark. Detail scales with the quality tier (the low tier builds a
  simplified LOD with no textures, wash or decals). `SubMesh` and `RovVisual`
  keep their public API.

- Phase F, F0-CORE: **quality tiers v2** (`src/core/Quality.ts`,
  `src/core/config/quality.ts`). There are now four tiers (`low`, `medium`,
  `high`, `ultra`) plus an `auto` setting. `auto` detects a tier from the GPU
  string, GPU limits, core count, device memory and mobile hints (mobile user
  agent, coarse pointer with no hover, screen size). `?tier=auto` forces
  detection.
- Phase F, F0-CORE: **dynamic resolution**. When the tier was auto-detected, the
  pixel ratio steps down while the smoothed frame time is over budget and steps
  back up when there is headroom. `?dynres=1` forces it on and `?dynres=0`
  turns it off.
- Phase F, F0-CORE: **`window.__game.perf`** reports draw calls and triangles
  (post pass included), smoothed frame time, the tier and how it was chosen,
  the pixel ratio and the resolution scale. `window.__game.quality` holds the
  tier decision.
- Phase F, F0-CORE: **asset service** (`src/core/assets/`). It has GLTF, Draco,
  Meshopt and KTX2 loaders, a glTF cache and a texture cache, and a typed
  `AssetManifest` with `preload()`. Props GLB loading now goes through it. The
  Basis KTX2 transcoder is vendored in `public/assets/decoders/basis/`. The
  build strips three's default decoder URLs so no second copy of the Draco or
  Basis files ships.
- Phase F, F0-CORE: **Auto** and **Ultra** entries in Settings → Graphics tier.
- Backlog cleanup (2026-11-01 targeted review): V-lostcity-upper-light (horizon data, tried) replaced by V-lostcity-carbonate-flank; V-endurance-accent, V-hunga-kama-subject, V-opening-dark remainder and V-coral-variant folded into DONE work or V-coral-sponge-garden.
