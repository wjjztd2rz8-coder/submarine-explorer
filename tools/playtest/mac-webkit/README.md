# The Mac's own WebKit

Safari cannot be driven unless its owner allows remote automation. This small app shows a page in the same
system WebKit instead, muted, with nothing stored. Build and run from the repository root; everything it
makes goes to `.prof/`, which you delete afterwards. Serve a build without COOP and COEP headers: the live
site has none, and Safari's clock is coarser without them.

```
mkdir -p .prof/{out,tmp} .prof/sys/Bathy.app/Contents/MacOS
cp tools/playtest/mac-webkit/Info.plist .prof/sys/Bathy.app/Contents/
swiftc -O tools/playtest/mac-webkit/main.swift -o .prof/sys/Bathy.app/Contents/MacOS/Bathy
codesign -s - -f .prof/sys/Bathy.app
node tools/playtest/mac-webkit/run.mjs <label> <port> great-blue-hole [gl]     # a cold dive, .prof/out/<label>.json
python3 tools/playtest/mac-webkit/jitter.py .prof/out/<label>.json             # how even the frames are
node tools/playtest/mac-webkit/bench.mjs system|chromium|webkit great-blue-hole <port>   # cost of a frame, by pass
```

A strip of the window stays in sight at the right edge of the screen. It should: a covered window has been seen
to fall to 30 frames a second, then to under 20, some 35 s after it was covered, though not every time.

`dive.mjs <system|chromium|webkit> <label> <port> <site> <dive|held|covered|animal>` drives the same scenario in
any of them. `held` gives the page every second, then every third refresh, and logs when the graphics card was
done. `covered` hides the window's seen edge behind
another process's strip; macOS does not always slow it then. `heavy` makes each drawn frame 24 ms dearer: a machine
that really is slow. `animal`
scans one and opens its close view twice. `motion.py` tells how evenly the view moved; it needs a build that calls
`window.__moved?.(nowMs, f.dt, ctx.rig.camera, f.steps, f.frozen)` at the end of `frame()` in `src/app/loop.ts`.

Check first that the display is on and the screen unlocked (`ioreg -n Root -d1 -a`: `CGSSessionScreenIsLocked`).
