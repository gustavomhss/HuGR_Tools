#!/bin/bash
cd /Users/gustavoschneiter/Documents/hugr-datadog-toolkit/packages/sentry
RDIR="$(pwd)/stryker-results"
mkdir -p "$RDIR"

run_one() {
  local h="$1"
  local RDIR="$2"
  local cfg="${RDIR}/${h}-config.json"
  cat > "$cfg" << INNER
{"plugins":["@stryker-mutator/vitest-runner"],"mutate":["src/tools/${h}/handler.ts"],"testRunner":"vitest","reporters":["json"],"concurrency":"50%","timeoutMS":60000,"dryRunTimeoutMinutes":10,"thresholds":{"break":null},"vitest":{"configFile":"vitest.stryker.config.ts"},"ignoreStatic":true}
INNER
  pnpm exec stryker run -c "$cfg" 2>/dev/null
  if [ -f "reports/mutation/mutation.json" ]; then
    cp reports/mutation/mutation.json "${RDIR}/${h}.json" 2>/dev/null
  fi
}
export -f run_one

handlers=$(ls -1d src/tools/tl_*/ | xargs -I{} basename {})
count=$(echo "$handlers" | wc -l | tr -d ' ')
echo "Running $count handlers, 5 parallel..."
echo "$handlers" | xargs -P 5 -I{} bash -c 'run_one "$1" "$2"' _ {} "$RDIR"

echo ""
echo "=== RESULTS ==="
for f in ${RDIR}/tl_*.json; do
  [ -f "$f" ] || continue
  h=$(basename "$f" .json)
  python3 -c "
import json
data=json.load(open('$f'))
for fn,fd in data.get('files',{}).items():
  ms=fd.get('mutants',[])
  k=sum(1 for m in ms if m['status']=='Killed')
  s=sum(1 for m in ms if m['status']=='Survived')
  t=k+s
  if t>0:
    p=k/t*100
    i='✅' if p>=90 else '⚠️' if p>=70 else '🔴'
    print(f'{i} {h:42s} {k:>3}/{t:<3} ({p:.1f}%)')
" 2>/dev/null
done

echo ""
python3 -c "
import json,glob
tk,ts,tt,c=0,0,0,0
for f in sorted(glob.glob('${RDIR}/tl_*.json')):
  data=json.load(open(f))
  for fn,fd in data.get('files',{}).items():
    ms=fd.get('mutants',[])
    k=sum(1 for m in ms if m['status']=='Killed')
    s=sum(1 for m in ms if m['status']=='Survived')
    t=k+s
    if t>0: tk+=k;ts+=s;tt+=t;c+=1
if tt>0: print(f'OVERALL: {tk}/{tt} ({tk/tt*100:.1f}%) — {ts} survived across {c} handlers')
"
