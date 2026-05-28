#!/bin/bash
# Run Stryker sequentially but with NO concurrency config (uses default)
cd /Users/gustavoschneiter/Documents/hugr-datadog-toolkit/packages/sentry
RDIR="$(pwd)/stryker-results"
rm -f "$RDIR"/tl_*.json 2>/dev/null

for handler in $(ls -1d src/tools/tl_*/ | xargs -I{} basename {}); do
  cat > stryker.config.json << EOF
{"plugins":["@stryker-mutator/vitest-runner"],"mutate":["src/tools/${handler}/handler.ts"],"testRunner":"vitest","reporters":["json"],"timeoutMS":60000,"dryRunTimeoutMinutes":10,"thresholds":{"break":null},"vitest":{"configFile":"vitest.stryker.config.ts"},"ignoreStatic":true}
EOF
  pnpm exec stryker run 2>/dev/null
  if [ -f "reports/mutation/mutation.json" ]; then
    cp reports/mutation/mutation.json "$RDIR/${handler}.json"
  fi
  
  # Print result immediately
  python3 -c "
import json
try:
  data=json.load(open('$RDIR/${handler}.json'))
  for fn,fd in data.get('files',{}).items():
    ms=fd.get('mutants',[])
    k=sum(1 for m in ms if m['status']=='Killed')
    s=sum(1 for m in ms if m['status']=='Survived')
    t=k+s
    if t>0:
      p=k/t*100
      i='✅' if p>=90 else '⚠️' if p>=70 else '🔴'
      print(f'{i} {\"${handler}\":42s} {k:>3}/{t:<3} ({p:.1f}%)')
except: print(f'❌ ${handler}: no report')
" 2>/dev/null
done
