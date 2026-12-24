# Bathyline

The ocean to scale, from the surface to 10,935 metres down, with thirteen real places hung at their true depths. Pick one, fall through the dark in a submarine, send a sonar ping to see what answers, and light what you find.

**[Play in your browser](https://wjjztd2rz8-coder.github.io/submarine-explorer/)** — desktop, phone, keyboard, gamepad, or touch. Requires WebGL2.

## Three dives to try first

- **Titanic (3,800 m)** — Fall nearly four kilometres into the North Atlantic until the bow resolves out of the dark, then follow the trail of coal, china, and boilers across 600 metres of mud to the stern.
- **Hudson Canyon (940 m)** — Off New York, follow the drowned river channel down steep rocky walls. Send a ping, listen for the clicks that answer back, and stay still when something comes out of the dark to look at you.
- **Blake Plateau (750 m)** — Cross the largest known deep-sea coral reef on Earth, tens of thousands of snow-white coral hills under the Gulf Stream. Once you make your first find, switch your lamps off and let your eyes adjust.

The other ten dives span the Great Blue Hole, Hunga Tonga before the 2022 eruption, Lost City's white carbonate towers, Kamaʻehuakanaloa, Axial Seamount, Monterey Canyon, Shackleton's _Endurance_, _Bismarck_, Beebe's 400 °C black smokers, and Challenger Deep.

## Controls

| Action                     | Keyboard & mouse      | Gamepad                       | Touch               |
| -------------------------- | --------------------- | ----------------------------- | ------------------- |
| Move and turn              | `W` `A` `S` `D`       | Left stick                    | Left pad            |
| Rise and sink              | `Space` / `C`         | `A` / `B`                     | Right slider        |
| Sonar ping                 | Tap `E`               | Tap `LB`                      | Tap **Ping**        |
| Record a find              | Hold `E` (when close) | Hold `LB`                     | Hold **Ping**       |
| Lamps on / off             | `L`                   | `X`                           | **Lights**          |
| Look around / zoom         | Drag / wheel          | Right stick                   | Drag / pinch        |
| Photo mode / Journal / Map | `P` / `J` / `M`       | `Start` / D-pad left / `Back` | **Photo** / **Map** |
| Surface (end dive)         | `U`                   | D-pad right                   | **Surface**         |
| Pause                      | `Esc`                 | —                             | Pause button        |

Full rebinding, Arcade / Realistic modes, captions, and reduced motion are under **Settings** and **Controls**.

## What is real, and what is staged

Every seafloor is built from real public seafloor maps (the Global Multi-Resolution Topography synthesis), and every fact and depth milestone comes from published science and survey records cited in the in-game **Journal**.

Public seafloor grids are tens of metres per cell, too coarse to hold a ship's railing, a chimney mouth, or a coral head. Wrecks, hydrothermal towers, coral thickets, and markers are recreated from published surveys and tagged **Recreation** in the Journal; staged encounters and wildlife sightings are tagged **Game addition**. Sonar echoes are slowed about five times so you can hear them as separate answers.

## Run and build

Needs Node 22.12+ and Python 3.9+ (standard library only for data tools).

```bash
npm install
npm run dev      # http://localhost:5173
```

| Command                 | What it does                              |
| ----------------------- | ----------------------------------------- |
| `npm run dev`           | Local Vite dev server                     |
| `npm run build`         | Typecheck and production build to `dist/` |
| `npm run preview`       | Serve `dist/` locally                     |
| `npm test`              | Vitest unit tests                         |
| `npm run typecheck`     | TypeScript check only                     |
| `npm run check:content` | Validate all 13 landmark packs            |

Heightmaps are checked in; regenerate with `python3 tools/fetch_all.py` and `python3 tools/compress_tiles.py`.

## Licence and data credits

Code: [MIT](LICENSE). Game content: [LICENSE-CONTENT.md](LICENSE-CONTENT.md). Asset and model credits: [ATTRIBUTION.md](ATTRIBUTION.md).

Bathymetry: Global Multi-Resolution Topography (GMRT) synthesis — [Ryan et al. (2009)](https://doi.org/10.1029/2008GC002332). In-game **Data credits** lists the tile source for each dive.
