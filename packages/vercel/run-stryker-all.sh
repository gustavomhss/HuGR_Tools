#!/bin/bash
cd /Users/gustavoschneiter/Documents/hugr-datadog-toolkit/packages/vercel
for h in $(ls -1d src/tools/tl_*/ | xargs -I{} basename {} | sort); do
  cat > stryker.config.json << EOF
{"plugins":["@stryker-mutator/vitest-runner"],"mutate":["src/tools/${h}/handler.ts"],"testRunner":"vitest","reporters":["json"],"timeoutMS":60000,"dryRunTimeoutMinutes":10,"thresholds":{"break":null},"vitest":{"configFile":"vitest.stryker.config.ts"},"ignoreStatic":true}
EOF
  pnpm exec stryker run 2>/dev/null
  cp reports/mutation/mutation.json stryker-results/${h}.json 2>/dev/null
done
