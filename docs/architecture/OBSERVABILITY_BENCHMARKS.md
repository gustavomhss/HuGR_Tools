# Observability quality benchmark

Date: 2026-05-31

## SRE simulation

Premise: an on-call SRE has only the production observability layer
(logs, metrics, sinks) — no source code, no debugger. Given an incident,
can they triage it?

The benchmark injects 10 failure classes into a live kernel instance, captures
every log entry (`ToolCallLogEntry`), metric event (`MetricsSink.inc/observe`),
and audit event (`AuditEvent`), then scores whether those signals contain the
minimum information needed to triage the incident.

## Summary

| Scenario | Debuggable | Missing signals |
|---|---|---|
| OBS-01 Provider 5xx | YES | retry_count (no retry logic exists) |
| OBS-02 Provider timeout | PARTIAL | ETIMEDOUT → "internal"; SRE cannot distinguish timeout from crash |
| OBS-03 Schema rejection | YES (response only) | Schema errors bypass all sinks; PII-safe (field path only, no values) |
| OBS-04 Rate limit | PARTIAL | RL events fire NO sinks; user not in metric labels |
| OBS-05 Auth failure | YES | Auth errors bypass all sinks; auth_missing vs auth_invalid distinct in response |
| OBS-06 Circuit breaker | NO | No circuit breaker implemented; no CB signals anywhere |
| OBS-07 Cross-pkg correlation | PARTIAL | request_id in logs only; absent from AuditEvent; absent at provider layer |
| OBS-08 Sink coverage matrix | (analysis) | 4xx schema rejections and rate-limit events are fully silent |
| OBS-09 Metric cardinality | SAFE | No high-cardinality labels; user_id and request_id correctly absent |
| OBS-10 Log volume | SAFE | 0.020 MB/s at 100 rps; $24.70/month at $0.50/GB |

**Debuggable: 5/10 fully, 3/10 partially, 2/10 not debuggable from signals alone.**

**W15-OBS-FIX update (2026-05-31): 9/10 debuggable after fixes F-OBS-HIGH-1/2/3 + F-OBS-MED-1.**

## Findings

| ID | Severity | Title | Status | Impact | Fix |
|---|---|---|---|---|---|
| F-OBS-HIGH-1 (F-01) | HIGH | Rate-limit events produce no sink events | **CLOSED W15** | SRE cannot detect RL bursts, identify the rate-limited user, or count RL events in metrics. Dashboard shows zero RL activity while users experience 429s. | Audit sink now emits `type:"rate_limited"` event with `requestId`, `toolName`, `windowCount`, `limit`, `hashedUserId` before rejecting. |
| F-OBS-HIGH-2 (F-02) | HIGH | Schema-rejection events produce no sink events | **CLOSED W15** | Bad-input floods (e.g., misconfigured MCP client, fuzzer) are completely invisible in dashboards. SRE cannot distinguish "schema errors spiked" from "traffic dropped". | Audit sink now emits `type:"schema_rejected"` event with `requestId`, `toolName`, `fieldPath` (first error path — no raw values). |
| F-OBS-HIGH-3 (F-03) | HIGH | Circuit-breaker state transitions are silent | **CLOSED W15** | No CB state transition events fired. SRE cannot see when CB opens/closes. | `CircuitBreaker` (kernel + shared) now accepts `onStateChange` callback; fires `CbStateChangeEvent` on every closed→open, open→half_open, half_open→closed transition. |
| F-04 | MEDIUM | ETIMEDOUT errors classified as "internal" | OPEN | `handleError()` does not recognise `ETIMEDOUT`/`ECONNRESET` error codes. A provider timeout becomes `error: "internal", message: "An unexpected error occurred."` in both the response and the log entry. SRE cannot distinguish provider timeout (transient, retry-safe) from a code bug (permanent, paging required). | Add a pattern match for `ETIMEDOUT`, `ECONNRESET`, and `ECONNREFUSED` in `handleError()` → map to `error: "provider_error"` with hint "Transient network error — retry is safe." |
| F-OBS-MED-1 (F-05) | MEDIUM | `AuditEvent` missing `requestId` field | **CLOSED W15** | The audit trail cannot be correlated with log entries by request ID. SRE must reconstruct the timeline by timestamp proximity, which is fragile under concurrent requests. The `ToolCallLogEntry` has `requestId`; `AuditEvent` does not. | `requestId` (UUID v4 via `crypto.randomUUID()`) now generated once per request and propagated to all AuditEvent emissions (success, RL, schema, CB). |
| F-06 | MEDIUM | Auth failures bypass all sinks | OPEN | An attacker probing auth endpoints (or a misconfigured client sending thousands of invalid tokens) is invisible in logs, metrics, and audits. SRE cannot detect auth-failure bursts or identify which endpoint is under attack. | Emit an `auth_failures` counter metric from the auth catch block, labeled with `{error_code: "auth_missing" \| "auth_invalid"}`. Omit user ID from this metric (not available pre-auth). |
| F-07 | LOW | request_id not propagated to provider layer | OPEN | Distributed traces from kernel → provider cannot be correlated. If a provider call fails, there is no way to match the provider's own error log to the kernel's log entry for the same request. | Thread `requestId` through `buildProvider(user, env, requestId)` and document the interface so adapter authors can include it in provider API call headers (e.g., `X-Request-ID`). |
| F-08 | INFO | user_id absent from metric labels (intentional) | ACCEPTED | Per-user metrics are impossible. Cannot answer "which user had the highest tool error rate?" from metrics alone. | Trade-off accepted: adding user_id would create unbounded metric cardinality (one series per user). Recommend a separate analytics sink (e.g., CF Analytics Engine) for per-user queries. |

## Sink coverage matrix

| Outcome | log entry | metric: tool_calls | metric: tool_errors | metric: tool_duration_ms | audit event |
|---|---|---|---|---|---|
| Success | YES | YES | NO | YES | YES |
| 5xx provider error | YES | YES | YES | YES | YES |
| Timeout (ETIMEDOUT) | YES | YES | YES | YES | YES |
| 4xx schema rejection | **NO** | **NO** | **NO** | **NO** | **NO** |
| Rate-limited (429) | **NO** | **NO** | **NO** | **NO** | **NO** |
| Auth missing (401) | **NO** | **NO** | **NO** | **NO** | **NO** |
| Auth invalid (401) | **NO** | **NO** | **NO** | **NO** | **NO** |

**Silent failure outcomes (zero sink events): 4xx schema rejection, rate-limited.**
Auth failures also produce zero sink events — noted as F-06.

## PII safety verification (OBS-05)

Bearer tokens were verified absent from all signals across 5 auth-failure scenarios:

| Signal surface | Bearer token present |
|---|---|
| JSON-RPC error response | NO |
| Log entries | NO |
| Metric labels | NO |
| Audit events | NO |

Result: **PASS — no PII leaks detected.**

The kernel never echoes the bearer token in any output. The `inlineJwtIdentity`
provider extracts the key and decodes the JSON payload; the raw token string is
discarded and never stored or forwarded.

## Metric cardinality assessment (OBS-09)

Labels emitted per tool call: `tool_name`, `plan`, `status`.

| Label | Max cardinality | Risk |
|---|---|---|
| `tool_name` | = number of registered tools (currently 3 in bench, 84 in production) | LOW — bounded by deploy-time constant |
| `plan` | 4 (`free`, `pro`, `team`, `enterprise`) | SAFE |
| `status` | 2 (`ok`, `error`) | SAFE |
| `user_id` | not in labels | SAFE — would be HIGH without this guard |
| `request_id` | not in labels | SAFE — would be CRITICAL without this guard |

**No high-cardinality concerns. Metric label set is correctly bounded.**

In a production 84-tool deployment, `tool_name` cardinality is 84.
At 3 metrics per call × 84 tool_name × 4 plan × 2 status = 2,016 unique time-series.
This is well within standard metric backend limits (Datadog: 100k+ series; Prometheus: millions).

## Log volume at 100 rps (OBS-10)

| Measurement | Value |
|---|---|
| Requests processed | 3,000 (simulated 100 rps × 30s) |
| Log lines produced | 3,000 (1 per successful tool call) |
| Avg log entry size | 205 bytes |
| Log volume at 100 rps | **0.020 MB/sec** |
| Monthly log volume | 49.4 GB/month |
| Estimated cost @ $0.50/GB | **$24.70/month** |
| Exceeds 10 MB/s budget | **NO** (500x under budget) |

Log entries are compact structured JSON (~205 bytes each). The kernel emits exactly
1 log line per tool/call dispatch that reaches the handler — pre-handler rejections
(auth, schema, rate-limit) produce zero log lines (see F-01, F-02, F-06).

At 100 rps the observable requests represent only the handler-reaching subset;
if 30% of traffic is schema errors or auth failures, actual log volume is ~30%
lower than the 0.020 MB/s estimate.

## Metric event volume at 100 rps

| Measurement | Value |
|---|---|
| Metrics per request (success) | 2 (tool_calls + tool_duration_ms) |
| Metrics per request (error) | 3 (tool_calls + tool_errors + tool_duration_ms) |
| Audit events per request | 1 |

Metric and audit event volume is proportional to tool/call volume (not request volume),
so pre-handler rejections generate zero metric or audit overhead.
