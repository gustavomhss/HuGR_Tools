#!/bin/bash
# Toolkit E2E Validation — 4 Phases
# Usage: ./validate-toolkit.sh {toolkit} {API_KEY_VAR}
# Example: ./validate-toolkit.sh sentry SENTRY_AUTH_TOKEN
#          ./validate-toolkit.sh stripe STRIPE_API_KEY
#          ./validate-toolkit.sh vercel VERCEL_TOKEN
#          ./validate-toolkit.sh supabase SUPABASE_API_KEY

set -euo pipefail

TOOLKIT="${1:-}"
KEY_VAR="${2:-}"
ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"

if [ -z "$TOOLKIT" ] || [ -z "$KEY_VAR" ]; then
  echo "Usage: $0 <toolkit> <API_KEY_ENV_VAR>"
  echo ""
  echo "Examples:"
  echo "  $0 sentry SENTRY_AUTH_TOKEN"
  echo "  $0 stripe STRIPE_API_KEY"
  echo "  $0 vercel VERCEL_TOKEN"
  echo "  $0 supabase SUPABASE_API_KEY"
  exit 1
fi

# Load API key from .env
KEY_VALUE=$(grep "^${KEY_VAR}=" "$ROOT_DIR/.env" 2>/dev/null | cut -d= -f2- || echo "")
if [ -z "$KEY_VALUE" ]; then
  echo "ERROR: ${KEY_VAR} not found in .env"
  exit 1
fi
export "$KEY_VAR=$KEY_VALUE"

PASS=0
FAIL=0
TOTAL=0

run_phase() {
  local phase_name="$1"
  local cmd="$2"
  local phase_num="$3"

  echo ""
  echo "╔══════════════════════════════════════════════════════════╗"
  echo "║  Phase $phase_num: $phase_name"
  echo "╚══════════════════════════════════════════════════════════╝"
  echo ""

  TOTAL=$((TOTAL + 1))
  if eval "$cmd"; then
    echo ""
    echo "  ✅ Phase $phase_num PASSED"
    PASS=$((PASS + 1))
  else
    echo ""
    echo "  ❌ Phase $phase_num FAILED"
    FAIL=$((FAIL + 1))
  fi
}

echo "╔══════════════════════════════════════════════════════════╗"
echo "║  TOOLKIT VALIDATION — ${TOOLKIT^^}"
echo "║  4 Phases: Unit → Integration → Hardcore → LLM"
echo "╚══════════════════════════════════════════════════════════╝"

# Phase 1: Unit Tests
run_phase "Unit Tests" \
  "cd '$ROOT_DIR/packages/$TOOLKIT' && npx vitest run 2>&1 | tail -5" \
  "1"

# Phase 2: Integration Tests
if [ -f "$ROOT_DIR/packages/$TOOLKIT/src/tools/__tests__/integration-all-tools.test.ts" ]; then
  run_phase "Integration Tests (Real API)" \
    "cd '$ROOT_DIR/packages/$TOOLKIT' && npx vitest run src/tools/__tests__/integration-all-tools.test.ts 2>&1 | tail -5" \
    "2"
else
  echo ""
  echo "  ⚠️  Phase 2: SKIPPED (no integration-all-tools.test.ts)"
  TOTAL=$((TOTAL + 1))
fi

# Phase 3: Hardcore Audit
if [ -f "$ROOT_DIR/packages/$TOOLKIT/src/tools/__tests__/hardcore-audit.test.ts" ]; then
  run_phase "Hardcore Audit (Security + Chaos)" \
    "cd '$ROOT_DIR/packages/$TOOLKIT' && npx vitest run src/tools/__tests__/hardcore-audit.test.ts 2>&1 | tail -5" \
    "3"
else
  echo ""
  echo "  ⚠️  Phase 3: SKIPPED (no hardcore-audit.test.ts)"
  TOTAL=$((TOTAL + 1))
fi

# Phase 4: LLM Validation
if [ -f "$ROOT_DIR/packages/forge/goldens/${TOOLKIT}.json" ]; then
  run_phase "LLM Validation (10 Dimensions)" \
    "cd '$ROOT_DIR/packages/forge' && npx tsx run-llm-validation.ts generate-deterministic --toolkit $TOOLKIT 2>&1 | tail -3 && npx tsx run-${TOOLKIT}-validation.ts 2>&1 | tail -5" \
    "4"
else
  echo ""
  echo "  ⚠️  Phase 4: SKIPPED (no goldens/${TOOLKIT}.json — run generate-deterministic first)"
  TOTAL=$((TOTAL + 1))
fi

# TypeScript compilation check
echo ""
echo "── TypeScript Compilation ──"
cd "$ROOT_DIR/packages/$TOOLKIT"
if npx tsc --noEmit 2>&1 | tail -1; then
  echo "  ✅ Compiles clean"
else
  echo "  ❌ Compilation errors"
  FAIL=$((FAIL + 1))
fi

# MCP Server check
echo ""
echo "── MCP Server ──"
if [ -f "$ROOT_DIR/packages/$TOOLKIT/mcp-stdio.ts" ]; then
  INIT_RESULT=$(echo '{"jsonrpc":"2.0","method":"initialize","id":1}' | "$KEY_VAR=$KEY_VALUE" npx tsx "$ROOT_DIR/packages/$TOOLKIT/mcp-stdio.ts" 2>/dev/null | head -1)
  if echo "$INIT_RESULT" | grep -q "protocolVersion"; then
    TOOLS_COUNT=$(echo '{"jsonrpc":"2.0","method":"tools/list","id":2}' | "$KEY_VAR=$KEY_VALUE" npx tsx "$ROOT_DIR/packages/$TOOLKIT/mcp-stdio.ts" 2>/dev/null | node -e "const d=JSON.parse(require('fs').readFileSync('/dev/stdin','utf-8'));console.log(d.result?.tools?.length??0)")
    echo "  ✅ MCP server works ($TOOLS_COUNT tools registered)"
  else
    echo "  ❌ MCP server failed to initialize"
  fi
else
  echo "  ⚠️  No mcp-stdio.ts found"
fi

# Final summary
echo ""
echo "╔══════════════════════════════════════════════════════════╗"
echo "║  RESULTS — ${TOOLKIT^^}"
echo "╠══════════════════════════════════════════════════════════╣"
echo "║  Passed: $PASS/$TOTAL phases"
if [ "$FAIL" -eq 0 ]; then
  echo "║  Verdict: ✅ PRODUCTION READY"
else
  echo "║  Verdict: ❌ $FAIL PHASE(S) FAILED"
fi
echo "╚══════════════════════════════════════════════════════════╝"

exit "$FAIL"
