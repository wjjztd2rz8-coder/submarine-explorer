"""How evenly the picture moves: python3 motion.py <run.json>...  (runs of dive.mjs)
Step error: the delta the game moved by, against the beats the frame really took. Turn: degrees the view turned
from one picture to the next; `wobble` is what is left after the slow change of a turn is taken out, in per cent
of the usual step and in device pixels at the middle of the picture."""
import json, math, statistics as st, sys

def q(a, k): return sorted(a)[int(k * (len(a) - 1))]

for p in sys.argv[1:]:
    d = json.load(open(p)); m = {k: t for t, k in d['marks']}
    end = m['end']
    M = [x for x in d['moved'] if m['straight'] <= x[0] <= end and not x[10]]
    gaps = [b[0] - a[0] for a, b in zip(M, M[1:])]
    steady = [g for g in gaps if g < 40]
    beat = st.mean(steady) if abs(st.mean(steady) - 1000 / 60) < 1 else 1000 / 60
    n = [max(1, round(g / beat)) if g > 1.7 * beat else 1 for g in gaps]
    err = [x[2] * 1000 - k * beat for x, k in zip(M[1:], n)]
    drift, s = [], 0.0
    for x, g in zip(M[1:], gaps):
        s += x[2] * 1000 - g; drift.append(s)
    raw = [g - k * beat for g, k in zip(gaps, n)]
    out = [f"{p.split('/')[-1]:22} n {len(M)} beat {beat:.3f} raw sd {st.pstdev(raw):.2f} max {max(map(abs, raw)):.1f} | dt error sd {st.pstdev(err):.3f} p99 {q([abs(e) for e in err], .99):.2f} max {max(map(abs, err)):.2f} | drift {min(drift):.1f}..{max(drift):.1f} ms | steps 0/1/2 {[sum(x[9] == k for x in M) for k in (0, 1, 2)]}"]
    # yaw, unwrapped, over the turn; and the way travelled in the straight part
    def wobble(v):
        # second difference of a smooth motion is ~0; for white noise in the step its sd is sqrt(6) times the noise
        r = [b - (a + c) / 2 for a, b, c in zip(v, v[1:], v[2:])]
        return r
    T = [x for x in M if x[0] >= m['turn']]
    yaw = [math.degrees(math.atan2(x[3], x[5])) for x in T]
    dy = [((b - a + 180) % 360) - 180 for a, b in zip(yaw, yaw[1:])]
    S = [x for x in M if x[0] < m['turn'] - 2500]
    ds = [math.dist(a[6:9], b[6:9]) for a, b in zip(S, S[1:])]
    f = 840 / 2 / math.tan(math.radians(60 / 2)) * 2
    for name, v, px in (('turn', dy, True), ('way', ds, False)):
        mean = st.mean(abs(x) for x in v); r = [abs(x) for x in wobble(v)]
        if not mean: out.append(f'{name} none'); continue
        w = f"{name}: step {mean:.4f} {'deg' if px else 'm'} wobble rms {100 * st.pstdev(wobble(v)) / mean:.1f}% p99 {100 * q(r, .99) / mean:.1f}% max {100 * max(r) / mean:.0f}%"
        if px: w += f" = p99 {q(r, .99) * math.pi / 180 * f:.2f} px of {mean * math.pi / 180 * f:.1f} px"
        out.append(w)
    print('\n    '.join(out))
