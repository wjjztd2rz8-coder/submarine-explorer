import json,sys,statistics as st
for p in sys.argv[1:]:
    d=json.load(open(p));c=d['control']+1500
    F=[f for f in d['frames'] if f['phase']=='play' and f['t']>c]
    T=[f['t'] for f in F];n=len(T)
    # best 60 Hz-ish clock through the time stamps, then how far each stamp lies from it
    xs=range(n);mx=(n-1)/2;my=st.mean(T);per=sum((x-mx)*(y-my) for x,y in zip(xs,T))/sum((x-mx)**2 for x in xs)
    r=[y-(my+per*(x-mx)) for x,y in zip(xs,T)]
    g=[f['gap'] for f in F];q=lambda a,k:sorted(a)[int(k*(len(a)-1))]
    m=st.mean(g);ac=sum((a-m)*(b-m) for a,b in zip(g,g[1:]))/sum((a-m)**2 for a in g)
    l=[f['late'] for f in F if 'late' in f]
    print(f"{p.split('/')[-1]:26} n {n} period {per:.3f} | gap sd {st.pstdev(g):.2f} p1 {q(g,.01):.1f} p5 {q(g,.05):.1f} p95 {q(g,.95):.1f} p99 {q(g,.99):.1f} max {max(g):.1f} >20 {100*sum(x>20 for x in g)/n:.1f}% <13 {100*sum(x<13 for x in g)/n:.1f}% | off clock p1 {q(r,.01):.1f} p99 {q(r,.99):.1f} | neighbours corr {ac:.2f} | stamps whole ms {all(abs(t-round(t))<1e-6 for t in T)} | start after stamp p50 {st.median(l):.2f} p99 {q(l,.99):.2f}")
