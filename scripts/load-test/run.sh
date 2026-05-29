#!/usr/bin/env bash
# scripts/load-test/run.sh
#
# Load test runner for HuGR toolkit bundles using k6.
#
# Usage:
#   ./scripts/load-test/run.sh [scenario] [base_url]
#
# Examples:
#   ./scripts/load-test/run.sh                                    # defaults
#   ./scripts/load-test/run.sh read-heavy http://localhost:8787
#   ./scripts/load-test/run.sh read-heavy https://staging.example.workers.dev
#
# Prerequisites:
#   brew install k6      (macOS)
#   apt install k6       (Ubuntu — see https://k6.io/docs/getting-started/installation)
#
# Outputs:
#   Printed k6 summary to stdout
#   dist/load-test-report.json (machine-readable, written by k6 --out json)

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
DIST_DIR="${REPO_ROOT}/dist"

SCENARIO="${1:-read-heavy}"
BASE_URL="${2:-${SMOKE_BASE_URL:-http://localhost:8787}}"
SMOKE_TOKEN="${HUGR_SMOKE_TOKEN:-smoke-dev-token}"
REPORT_FILE="${DIST_DIR}/load-test-report.json"

# ---------------------------------------------------------------------------
# Validate k6 is available
# ---------------------------------------------------------------------------
if ! command -v k6 &>/dev/null; then
  echo "ERROR: k6 not found."
  echo ""
  echo "Install k6:"
  echo "  macOS:   brew install k6"
  echo "  Ubuntu:  sudo apt install k6"
  echo "  Other:   https://k6.io/docs/getting-started/installation"
  exit 1
fi

SCENARIO_FILE="${SCRIPT_DIR}/k6-scenarios/${SCENARIO}.js"
if [[ ! -f "${SCENARIO_FILE}" ]]; then
  echo "ERROR: scenario file not found: ${SCENARIO_FILE}"
  echo "Available scenarios:"
  ls "${SCRIPT_DIR}/k6-scenarios/"
  exit 1
fi

# ---------------------------------------------------------------------------
# Ensure dist/ exists for the report
# ---------------------------------------------------------------------------
mkdir -p "${DIST_DIR}"

echo "==================================================================="
echo "  HuGR Load Test"
echo "  Scenario : ${SCENARIO}"
echo "  Target   : ${BASE_URL}"
echo "  Report   : ${REPORT_FILE}"
echo "==================================================================="
echo ""

# ---------------------------------------------------------------------------
# Run k6
# ---------------------------------------------------------------------------
BASE_URL="${BASE_URL}" \
HUGR_SMOKE_TOKEN="${SMOKE_TOKEN}" \
k6 run \
  --out "json=${REPORT_FILE}" \
  "${SCENARIO_FILE}"

echo ""
echo "Report written to ${REPORT_FILE}"
