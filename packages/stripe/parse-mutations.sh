#!/bin/bash
# Parse all mutation results and output a summary
cd /Users/gustavoschneiter/Documents/hugr-datadog-toolkit/packages/stripe

echo "=== MUTATION TESTING SUMMARY ==="
echo ""

total_killed=0
total_survived=0
total_timeout=0
total_no_coverage=0
total_mutants=0
handler_count=0
below_90=""

for f in stryker-results/tl_*.json; do
  handler=$(basename "$f" .json)

  # Extract counts using node
  result=$(node -e "
    const data = require('./$f');
    const files = data.files || {};
    let killed=0, survived=0, timeout=0, noCov=0, ignored=0, total=0;
    for (const file of Object.values(files)) {
      for (const m of (file.mutants || [])) {
        if (m.status === 'Killed') killed++;
        else if (m.status === 'Survived') survived++;
        else if (m.status === 'Timeout') timeout++;
        else if (m.status === 'NoCoverage') noCov++;
        else if (m.status === 'Ignored') ignored++;
        total++;
      }
    }
    const detected = killed + timeout;
    const testable = total - ignored;
    const score = testable > 0 ? ((detected / testable) * 100).toFixed(1) : '0.0';
    console.log(killed + '|' + survived + '|' + timeout + '|' + noCov + '|' + ignored + '|' + total + '|' + score);
  " 2>/dev/null)

  if [ -z "$result" ]; then
    echo "  $handler: PARSE ERROR"
    continue
  fi

  IFS='|' read -r killed survived timeout noCov ignored total score <<< "$result"

  total_killed=$((total_killed + killed))
  total_survived=$((total_survived + survived))
  total_timeout=$((total_timeout + timeout))
  total_no_coverage=$((total_no_coverage + noCov))
  total_mutants=$((total_mutants + total - ignored))
  handler_count=$((handler_count + 1))

  status="OK"
  if (( $(echo "$score < 90" | bc -l) )); then
    status="LOW"
    below_90="$below_90  $handler: ${score}% (killed=$killed survived=$survived timeout=$timeout noCov=$noCov)\n"
  fi

  printf "  %-50s %6s%%  (K=%d S=%d T=%d NC=%d) %s\n" "$handler" "$score" "$killed" "$survived" "$timeout" "$noCov" "$status"
done

echo ""
echo "=== TOTALS ==="
overall_detected=$((total_killed + total_timeout))
if [ $total_mutants -gt 0 ]; then
  overall_score=$(echo "scale=1; $overall_detected * 100 / $total_mutants" | bc)
else
  overall_score="0.0"
fi
echo "  Handlers tested:  $handler_count"
echo "  Total mutants:    $total_mutants"
echo "  Killed:           $total_killed"
echo "  Survived:         $total_survived"
echo "  Timeout:          $total_timeout"
echo "  No Coverage:      $total_no_coverage"
echo "  Overall score:    ${overall_score}%"
echo ""

if [ -n "$below_90" ]; then
  echo "=== HANDLERS BELOW 90% ==="
  echo -e "$below_90"
fi
