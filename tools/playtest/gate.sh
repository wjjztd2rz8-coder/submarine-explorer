#!/usr/bin/env bash
# Quick gate (about 3 minutes; all 13 about 4.5): static checks, build, core units, three keyboard dives, one touch dive.
# Name all 13 sites only before a release that changes terrain, props or the find flow.
# Never longer than five minutes (the owner's rule): it stops itself at 290 s and says so.
# Usage: tools/playtest/gate.sh <gateDir> <port> [keyboard sites...]
#   GATE_TOUCH="site:WxH ..."  touch dives (default: Titanic in portrait; "none" to skip)
#   GATE_UNITS=0               skip the unit suite
#   GATE_PAR=6                 plays at once
#   GATE_FALLS="titanic ..."   keyboard dives that ride the whole fall (default: Titanic and the
#                              Blue Hole; "all" for every one). The rest skip it. Touch always rides.
# Writes <gateDir>/SUMMARY.txt; prints it at the end.
set -u
if [ -z "${GATE_LIMITED:-}" ]; then
  GATE_LIMITED=1 timeout 290 "$0" "$@"; code=$?
  [ $code = 124 ] && echo "FAIL: stopped at five minutes; make it shorter"
  exit $code
fi
export PATH=$HOME/.local/node/bin:$PATH
G=$(realpath -m "$1"); PORT=$2; shift 2
SITES=("$@")
if [ ${#SITES[@]} -eq 0 ]; then
  SITES=(titanic great-blue-hole monterey-canyon)
fi
TOUCH=${GATE_TOUCH:-"titanic:390x664"}
PAR=${GATE_PAR:-6}
FALLS=${GATE_FALLS:-"titanic great-blue-hole"}
mkdir -p "$G"; rm -f "$G/times.txt"; BEGAN=$(date +%s); S="$G/SUMMARY.txt"; : > "$S"
step() { local name=$1; shift; if "$@" > "$G/$name.log" 2>&1; then echo "PASS $name" > "$G/$name.result"; else echo "FAIL $name (see $G/$name.log)" > "$G/$name.result"; fi; }
units() {
  if npx vitest run > "$G/unit.log" 2>&1; then echo "PASS units: $(grep -E 'Tests +[0-9]' "$G/unit.log" | tail -1)" > "$G/units.result"
  else echo "FAIL units: $(grep -E 'Tests +[0-9]' "$G/unit.log" | tail -1) (see $G/unit.log)" > "$G/units.result"; fi
}
# Phase 1: independent checks side by side. Plays wait for them, so CPU load cannot skew play timings.
rm -f "$G"/*.result
step content npm run check:content &
step prettier npx prettier --check --cache --cache-location .cache/prettier . &
step typecheck npx tsc --noEmit &
step build npx vite build --outDir "$G/dist" --emptyOutDir &
if [ "${GATE_UNITS:-1}" = 1 ]; then units & fi
wait
cat "$G"/*.result >> "$S"
python3 -I -m http.server "$PORT" --bind 127.0.0.1 --directory "$G/dist" > /dev/null 2>&1 &
SRV=$!; trap 'kill $SRV 2>/dev/null' EXIT; sleep 1
URL="http://127.0.0.1:$PORT/"
# Phase 2: keyboard and touch plays share one pool of $PAR browsers. The longest start first, so
# no slot stands empty while one long dive finishes alone.
LONG=" t:titanic k:challenger-deep k:titanic k:hudson-canyon k:bismarck k:endurance k:hunga-tonga-caldera "
plays() {
  printf 'k %s\n' "${SITES[@]}"; [ "$TOUCH" = none ] || printf 't %s\n' $TOUCH
}
ordered() {
  plays | while read -r kind what; do
    before=${LONG%% "$kind:${what%%:*}" *}; [ "$before" = "$LONG" ] && rank=999 || rank=${#before}
    echo "$rank $kind $what"
  done | sort -sn -k1,1 | cut -d' ' -f2-
}
ordered | FALLS=" $FALLS " G="$G" URL="$URL" xargs -P "$PAR" -L1 sh -c '
  begun=$(date +%s)
  if [ "$0" = k ]; then
    case "$FALLS" in *" $1 "*|" all ") ;; *) export TOUR_SKIP_FALL=1 ;; esac
    TOUR_NO_ANTISTUCK=1 TOUR_NO_FINISH=1 node tools/playtest/tour.mjs "$G/shots-$1" "$1" 300 1280 720 "$URL" > "$G/play-$1.log" 2>&1
  else
    site=${1%%:*}; wh=${1#*:}
    TOUCH_FULL=1 node tools/playtest/touch-drive.mjs "$G/touch-$site-$wh" "${wh%x*}" "${wh#*x}" "$site" "$URL" 300 > "$G/touch-$site-$wh.log" 2>&1
  fi; echo "$(($(date +%s) - begun))s $0 $1" >> "$G/times.txt"; exit 0'
echo "--- keyboard (site finds/total debriefAt reveals errs)" >> "$S"
for s in "${SITES[@]}"; do
  grep -h '^RESULT' "$G/play-$s.log" | tail -1 | sed 's/^RESULT //' | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{try{const r=JSON.parse(d);console.log(r.site,`${r.finds}/${r.total}`,r.debrief?r.debriefAt:"NO-DEBRIEF",`reveals=${r.reveals}`,`errs=${r.errs.length}`)}catch{console.log(process.argv[1],"NO RESULT")}})' "$s" >> "$S"
done
if [ "$TOUCH" != none ]; then
  echo "--- touch (site viewport finds/total debriefAt errs)" >> "$S"
  for s in $TOUCH; do site=${s%%:*}; wh=${s#*:}
    tail -1 "$G/touch-$site-$wh.log" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{try{const r=JSON.parse(d);console.log(r.site,r.viewport,`${r.finds}/${r.total}`,r.debrief?r.debriefAt:"NO-DEBRIEF",`errs=${r.errors.length}`)}catch{console.log(process.argv[1],"NO RESULT")}})' "$site $wh" >> "$S"
  done
fi
kill $SRV 2>/dev/null
echo "took $(($(date +%s) - BEGAN)) s; slowest: $(sort -rn "$G/times.txt" | head -3 | paste -sd,)" >> "$S"
echo DONE >> "$S"; cat "$S"
