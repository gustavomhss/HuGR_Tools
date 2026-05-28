#!/bin/bash
# Run mutation testing on all 50 handlers sequentially
cd /Users/gustavoschneiter/Documents/hugr-datadog-toolkit/packages/stripe

mkdir -p stryker-results

for dir in src/tools/tl_*/; do
  handler=$(basename "$dir")

  # Skip if already done
  if [ -f "stryker-results/${handler}.json" ]; then
    echo "SKIP (already done): $handler"
    continue
  fi

  echo "=== $(date +%H:%M:%S) Running mutation for $handler ==="

  cat > stryker.config.json << EOFSTRYKER
{"plugins":["@stryker-mutator/vitest-runner"],"mutate":["src/tools/${handler}/handler.ts"],"testRunner":"vitest","reporters":["json"],"timeoutMS":60000,"dryRunTimeoutMinutes":10,"thresholds":{"break":null},"vitest":{"configFile":"vitest.stryker.config.ts"},"ignoreStatic":true}
EOFSTRYKER

  pnpm exec stryker run 2>&1 | tail -3

  if [ -f reports/mutation/mutation.json ]; then
    cp reports/mutation/mutation.json "stryker-results/${handler}.json"
    echo "SAVED: stryker-results/${handler}.json"
  else
    echo "NO REPORT for $handler"
  fi
done

echo ""
echo "=== ALL DONE ==="
echo "Results in stryker-results/"
ls -la stryker-results/
