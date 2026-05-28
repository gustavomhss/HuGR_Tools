#!/bin/bash
# Run Stryker on all 27 handlers, 5 in parallel
cd /Users/gustavoschneiter/Documents/hugr-datadog-toolkit/packages/sentry

RESULTS_DIR="/tmp/stryker-results"
mkdir -p "$RESULTS_DIR"

run_one() {
  local handler="$1"
  cat > "/tmp/stryker-${handler}.json" << EOF
{"plugins":["@stryker-mutator/vitest-runner"],"mutate":["src/tools/${handler}/handler.ts"],"testRunner":"vitest","reporters":["json"],"concurrency":1,"timeoutMS":60000,"dryRunTimeoutMinutes":10,"thresholds":{"break":null},"vitest":{"configFile":"vitest.stryker.config.ts"},"ignoreStatic":true}
EOF

  cp "/tmp/stryker-${handler}.json" stryker.config.json 2>/dev/null
  timeout 1800 pnpm exec stryker run -c "/tmp/stryker-${handler}.json" 2>/dev/null

  # Copy result
  if [ -f "reports/mutation/mutation.json" ]; then
    cp "reports/mutation/mutation.json" "$RESULTS_DIR/${handler}.json"
  fi
}

export -f run_one

# Get all handlers
handlers=$(ls -1d src/tools/tl_*/ | xargs -I{} basename {})

echo "Running Stryker on $(echo "$handlers" | wc -l | tr -d ' ') handlers, 5 in parallel..."
echo ""

# Run 5 in parallel using xargs
echo "$handlers" | xargs -P 5 -I{} bash -c 'run_one "$@"' _ {}

echo ""
echo "=== RESULTS ==="
for f in "$RESULTS_DIR"/tl_*.json; do
  handler=$(basename "$f" .json)
  python3 -c "
import json
data = json.load(open('$f'))
for fname, fdata in data.get('files', {}).items():
    mutants = fdata.get('mutants', [])
    k = sum(1 for m in mutants if m['status'] == 'Killed')
    s = sum(1 for m in mutants if m['status'] == 'Survived')
    t = k + s
    if t > 0:
        pct = k/t*100
        icon = '✅' if pct >= 90 else '⚠️' if pct >= 70 else '🔴'
        print(f'{icon} {\"$handler\":42s} {k:>3}/{t:<3} ({pct:.1f}%)')
" 2>/dev/null
done

echo ""
echo "=== OVERALL ==="
python3 -c "
import json, glob
total_k, total_s, total_t, count = 0, 0, 0, 0
for f in sorted(glob.glob('$RESULTS_DIR/tl_*.json')):
    data = json.load(open(f))
    for fname, fdata in data.get('files', {}).items():
        mutants = fdata.get('mutants', [])
        k = sum(1 for m in mutants if m['status'] == 'Killed')
        s = sum(1 for m in mutants if m['status'] == 'Survived')
        t = k + s
        if t > 0:
            total_k += k; total_s += s; total_t += t; count += 1
if total_t > 0:
    print(f'TOTAL: {total_k}/{total_t} ({total_k/total_t*100:.1f}%) — {total_s} survived across {count} handlers')
"
