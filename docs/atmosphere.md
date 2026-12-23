# Light and water

Below about 200 m the water is black-blue and the picture is whatever the lamps
reach. Everything here serves that. Tunables live in
`src/core/config/atmosphere.ts` (water, lamps, tiers) and `PING` in
`src/core/config/discovery.ts`.

| File                        | Owns                                                                             |
| --------------------------- | -------------------------------------------------------------------------------- |
| `src/render/Atmosphere.ts`  | fog, ambient, filtered sun and caustics as a continuous function of camera depth |
| `src/render/LampRig.ts`     | the lamps: key (shadows), flood, hull glow, gimbal, staged light for reveals     |
| `src/render/waterOptics.ts` | red loss along the light path, in every material; the ping's ink (`PING_GLSL`)   |
| `src/render/MarineSnow.ts`  | motes, bright only inside the beam                                               |
| `src/render/Glints.ts`      | the lights that answer a ping                                                    |
| `src/shaders/underwater.ts` | the post pass: beam, ping, bloom, grade, tone mapping                            |

## Depth

`Atmosphere.update()` interpolates between the depth stops, never cutting, so a
descent from the surface to the seabed is one long fade. `env:depthBand` fires
when the named band changes. `?depth=<metres>` spawns at a depth.

A site can have clearer water: `atmosphere.clarity` in `site.json` multiplies
the depth of every stop (Hunga Tonga uses 3.2, so its caldera floor is sunlit),
and `atmosphere.bands` overrides single stops.

## Lamps

A warm key (about 3200 K), a wide dim flood and a small glow round the hull. They
rest on the heading and swing up to `gimbalDeg` onto the objective once it is
near. Medium and High cast shadows from the key. During a reveal `LampRig.stage`
moves the key `stageDeg` round from the lens so the find is raked, not flat-lit.

Lamps dim to zero but are never hidden: a change in the number of lights makes
Three relink every program in the middle of a dive.

`waterOptics.ts` patches two of Three's shader chunks once at boot. Lamp light
loses red between lamp and surface, and again between surface and eye, so near
sand is warm and the far end of a wreck goes blue-green.

## The ping

`game/Ping.ts` holds the pulse, its answers and the rules for sending one
unasked (on arrival, after a find, when the player gets nowhere). `app/systems/ping.ts`
connects it to input, bus and drawing. On Medium and High the post pass
rebuilds world positions from the depth texture and draws the front, height
contours and silhouettes. Low has no post pass, so the same `PING_GLSL` runs in
each material's fog chunk. With reduced motion the drawing appears at once,
without the sweep.

A find is revealed in lamplight with the drawing faded out. Where the find is the
ground itself (`reveal.landscape`), `Ping.trace` sends one faint pulse from the
camera, which draws the shape no lamp could reach. It has no answers and no event.

Bus: `sonar:ping {origin, auto}`, `sonar:return {id, position, distanceM, objective}`.

## Post pass

The scene renders into a linear half-float target with a depth texture. Then:

1. Beam: ray-marched at half resolution, stopped by scene depth.
2. Bloom: quarter resolution, plus an eighth on High. The threshold sits above
   anything a lamp can light, so only true emitters glow.
3. Composite: ping, god rays near the surface, grade, vignette, ACES, sRGB and a
   little dither.

`render.ts` builds every shader in the scene shortly after the set pieces land, so
no camera move, ping or reveal waits for a compile.

There is no floor under the blacks. If something must be seen, light it.

## Tiers

| tier   | post | bloom | god rays | MSAA | snow | caustics px | beam steps | shadow map |
| ------ | ---- | ----- | -------- | ---- | ---- | ----------- | ---------- | ---------- |
| low    | no   | 0     | 0        | 0    | 600  | 0           | a cone     | none       |
| medium | yes  | 1     | 1        | 0    | 2400 | 128         | 10         | 1024       |
| high   | yes  | 2     | 2        | 4    | 6000 | 256         | 18         | 2048       |
