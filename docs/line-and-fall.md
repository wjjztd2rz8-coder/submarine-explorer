# The Line and the Fall

Home is the ocean drawn to scale, 0 to 10,935 m. The thirteen places hang on one vertical line at
their true depths. Choosing one starts the fall to it, and the fall ends in the dive. There is no
globe, mission list, briefing or loading screen.

| File                                         | Role                                                                                      |
| -------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `src/app/homeStartup.ts`                     | Starts the Line, then fetches the game chunks and the next dive's tile behind it.         |
| `src/ui/Line.ts`, `src/styles/line.css`      | Title, places, menu, depth readout. All input: wheel, drag, touch, arrows, gamepad.       |
| `src/descent/LineScroll.ts`, `lineLayout.ts` | Depth under the eye; which side each place hangs on, so close neighbours stay readable.   |
| `src/descent/OceanStage.ts`, `OceanView.ts`  | One WebGL ocean for both. Water, surface, rays, snow, creatures, the submarine.           |
| `src/descent/daylight.ts`                    | How much light of which colour is left at a depth. The only source for water colour here. |
| `src/descent/Fall.ts`, `fallCurve.ts`        | Clock, depth curve, camera shots, passes, hand-over. Pure curve, tested on its own.       |
| `src/ui/FallScreen.ts`                       | Place name, depth, milestones, Skip. Held-to-fall-faster and look-around input.           |
| `src/descent/milestones.ts`                  | Validates `data/milestones.json` and picks a well-spaced set for a dive.                  |
| `src/app/systems/descent.ts`                 | Holds the dive still under the fall, warms its shaders and textures, then hands over.     |
| `data/line/`, `tools/build_line.mjs`         | Measured per-site facts (depth, opening depth, hull rating, relief). Rebuilt by the tool. |

## Entry

- `/` opens the Line. A dive chosen there happens on the same page; the address becomes
  `?mission=<id>` (or `?tile=<id>` for a free dive).
- `?mission=<id>` opens straight on the fall.
- `?skipBriefing=1`, and the probe parameters (`tile`, `poi`, `at`, `depth`, `debrief`, `preset`,
  `debugProps`), skip the fall. Test tools use them.
- A place already dived gets a shorter fall. Reduced motion gets a calm one: a still camera, slow
  fades, no rushing particles.

## Bus

| Event               | Payload                           |
| ------------------- | --------------------------------- |
| `descent:start`     | `{ site, toDepthM }`              |
| `descent:depth`     | `{ depthM, speed01 }`, each frame |
| `descent:milestone` | `{ id, depthM }`                  |
| `descent:arrive`    | `{ site }`                        |

`ctx.descent.active` is true for the whole fall. Systems that start later than `descent:start`
(audio does) read `ctx.descent` to catch up. The HUD is hidden while it is true.

## The hand-over

The dive is built under the fall in small slices, so frames keep coming. The falling submarine is
lowered onto the dive's real spawn pose, the dive is rendered behind it, and the two pictures
dissolve over 1.5 s with the submarine in the same place in both. The game loop then takes over.
A skip dims the screen first and builds without slicing, so it arrives sooner.
