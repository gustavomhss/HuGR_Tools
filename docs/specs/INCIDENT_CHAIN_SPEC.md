# Incident Diagnosis Chain — Executable Specification v2.0

> **Status**: Executable spec (implementation-ready)
> **Design doc**: `INCIDENT_CHAIN_DESIGN.md` v1.5
> **Purpose**: Zero-ambiguity implementation blueprint. Every micro-operation
> spelled out. Every tool call parameterized. Every prompt literal.
> Every schema typed. Every validation rule coded.
>
> The executor is a robot. It does not interpret. It does not decide.
> It reads instruction N, executes instruction N, moves to instruction N+1.
>
> **This document describes HOW the chain runs.**
> The design doc describes WHAT it thinks and WHY.

---

## How to Read This Spec

Each step follows this exact structure:

```
STEP_ID:        unique identifier (e.g., "1.1", "1.2a")
TYPE:           LLM | CODE | LLM+TOOLS
MODEL:          which LLM model (for LLM/LLM+TOOLS steps)
TIMEOUT:        max duration before treating as failure

1. READS        — what this step receives from prior state
2. TOOL CALLS   — exact tool invocations (for TOOLS steps)
3. PROMPT       — exact system + user prompt (for LLM steps)
4. OUTPUT       — exact schema of what this step produces
5. EVIDENCE     — which evidence entries this step creates
6. VALIDATION   — exact DOD checks (pass/fail)
7. ON FAILURE   — exact behavior when something goes wrong
8. WRITES       — what gets written to chain state
```

---

## Runner Architecture

The chain runner is the orchestrator. It does not think. It executes steps
in the order defined by the dependency graph, manages state, and handles
parallelization.

### Runner Responsibilities

```
1. Accept trigger input from Ontology Flow UI (button press)
2. Validate trigger input against schema (reject if invalid)
3. Initialize chain state (empty)
4. Initialize evidence ledger (empty)
5. Execute steps in dependency order:
   - For sequential steps: execute one at a time
   - For parallel groups: execute all steps in group simultaneously
   - For join points: wait for ALL parallel steps to complete before proceeding
6. After each step completes:
   a. Validate step output against its schema
   b. Run DOD validation checks
   c. If DOD fails: retry ONCE with DOD failure feedback appended to prompt
   d. If retry also fails: mark step as FAILED, write null output, continue chain
   e. If DOD passes: write output to chain state
7. At decision gates: read gate inputs, apply gate logic, set route
8. Emit progress events after each step completes (for UI progress bar)
9. After final step: return complete output package
```

### Runner Does NOT

```
- Make any decisions not defined in this spec
- Choose which tools to call (that's defined per step)
- Modify prompts (prompts are literal — interpolate variables only)
- Skip steps (except when gate routing says to skip Phase 2)
- Retry more than once per step
- Continue past total timeout (see CHAIN TIMEOUT below)
```

### Chain Timeout

```
CHAIN_TIMEOUT = 600_000 ms (10 minutes)

If chain has not completed within 10 minutes:
  1. Mark all incomplete steps as TIMED_OUT
  2. Run step 4.5b (final assembly) with whatever outputs exist
  3. Mark final package with flag: INCOMPLETE_CHAIN_TIMEOUT
  4. Return what we have
```

### Progress Events

```
After each step completes, the runner emits:

{
  event: "step_complete",
  step_id: string,
  step_name: string,
  phase: number,
  status: "success" | "failed" | "degraded",
  duration_ms: number,
  steps_completed: number,
  steps_total: number,
  phase_progress: { completed: number, total: number },
  estimated_remaining_ms: number | null
}

The UI consumes these events to render the progress bar.
The runner calculates estimated_remaining_ms after step 1.5e
using the time estimation table defined in that step.
Before 1.5e, estimated_remaining_ms = null.
```

---

## Chain State

The chain state is a single mutable object that accumulates outputs
from every step. Each step READS from state and WRITES to state.
No step modifies another step's output — it only adds its own.

```typescript
interface ChainState {
  // Metadata
  run_id: string;                        // UUID, generated at chain start
  trigger: TriggerInput;                 // original input, immutable
  started_at: string;                    // ISO8601
  route: "FAST_PATH" | "STANDARD_PATH" | "CHAOTIC_PATH" | null;

  // Evidence ledger (append-only)
  evidence_ledger: EvidenceEntry[];

  // Step outputs (each step writes its key)
  step_1_1: Step1_1Output | null;
  step_1_2a: Step1_2aOutput | null;
  step_1_2b: Step1_2bOutput | null;
  step_1_2c: Step1_2cOutput | null;
  step_1_2d: Step1_2dOutput | null;
  step_1_2e: Step1_2eOutput | null;
  step_1_2f: Step1_2fOutput | null;
  step_1_3: Step1_3Output | null;
  step_1_4: Step1_4Output | null;
  step_1_5b: Step1_5bOutput | null;
  step_1_5c: Step1_5cOutput | null;
  step_1_5d: Step1_5dOutput | null;
  step_1_5e: Step1_5eOutput | null;
  step_2_1: Step2_1Output | null;
  step_2_2a: Step2_2Output | null;
  step_2_2b: Step2_2Output | null;
  step_2_2c: Step2_2Output | null;
  step_2_2d: Step2_2Output | null;
  step_2_3: Step2_3Output | null;
  step_2_4: Step2_4Output | null;
  step_3_1a: Step3_1Output | null;
  step_3_1b: Step3_1Output | null;
  step_3_1c: Step3_1Output | null;
  step_3_1d: Step3_1Output | null;
  step_3_1e: Step3_1Output | null;
  step_3_1f: Step3_1Output | null;
  step_3_2a: Step3_2aOutput | null;
  step_3_2b: Step3_2bOutput | null;
  step_3_3: Step3_3Output | null;
  step_3_4: Step3_4Output | null;
  step_3_5: Step3_5Output | null;
  step_4_1: Step4_1Output | null;
  step_4_2: Step4_2Output | null;
  step_4_3a: Step4_3aOutput | null;
  step_4_3b: Step4_3bOutput | null;
  step_4_3c: Step4_3cOutput | null;
  step_4_4a: Step4_4aOutput | null;
  step_4_4b: Step4_4bOutput | null;
  step_4_5a: Step4_5aOutput | null;
  step_4_5b: Step4_5bOutput | null;

  // Step metadata
  steps_completed: string[];             // list of completed step_ids
  steps_failed: string[];                // list of failed step_ids
  steps_degraded: string[];              // list of degraded step_ids

  // Timing
  step_durations: Record<string, number>; // step_id -> duration_ms

  // Flags
  flags: {
    CHAOTIC_UNCERTAINTY: boolean;
    HUMAN_ESCALATION_RECOMMENDED: boolean;
    LOW_CONFIDENCE: boolean;
    INCOMPLETE_CHAIN_TIMEOUT: boolean;
  };
}
```

### State Initialization

```
When the runner starts:

1. Generate run_id = crypto.randomUUID()
2. Record started_at = new Date().toISOString()
3. Copy trigger input into state.trigger
4. Set route = null
5. Set evidence_ledger = []
6. Set ALL step outputs to null
7. Set steps_completed = []
8. Set steps_failed = []
9. Set steps_degraded = []
10. Set step_durations = {}
11. Set ALL flags to false
```

---

## Shared Data Structures

### TriggerInput

```typescript
interface TriggerInput {
  monitor_id: string | null;       // Datadog monitor ID
  service_name: string | null;     // service name
  symptom: string | null;          // free-text symptom description

  // Optional with defaults
  environment: "production" | "staging" | "development";  // default: "production"
  lookback_minutes: number;        // default: 30
  status: "ongoing" | "resolved" | "unknown";             // default: "unknown"
}

// VALIDATION: at least one of monitor_id, service_name, symptom MUST be non-null.
// If all three are null, reject the trigger immediately. Do not start the chain.
```

### EvidenceEntry

```typescript
interface EvidenceEntry {
  evidence_id: string;            // format: "E-{step_id}-{seq}" e.g. "E-1.2a-001"
  fact: string;                   // the data point (max 500 chars)
  source_tool: string;            // which toolkit tool returned it, or "llm_inference"
  source_step: string;            // which chain step created it
  event_timestamp: string | null; // ISO8601 — when the evidenced event OCCURRED
  collected_at: string;           // ISO8601 — when the chain collected this evidence
  confidence: number;             // 1.0 for tool data, lower for inferred
}
```

### Evidence ID Generation

```
To generate an evidence_id for step X.Y:

1. Read the current evidence_ledger from chain state
2. Count how many entries have source_step = "X.Y"
3. seq = count + 1
4. evidence_id = "E-{step_id}-{seq:03d}"
   Example: first evidence from step 1.2a = "E-1.2a-001"
            second evidence from step 1.2a = "E-1.2a-002"
            first evidence from step 2.2b = "E-2.2b-001"
```

### StepStatus

```typescript
type StepStatus = "success" | "failed" | "degraded" | "skipped";

// success:  step completed and passed DOD
// failed:   step failed DOD after retry, or timed out
// degraded: step completed but with partial data (some tools failed)
// skipped:  step was not executed (e.g., Phase 2 on FAST PATH)
```

---

## Tool Call Protocol

Every tool call in this spec follows this exact protocol:

```
1. BEFORE calling the tool:
   - Log: "Calling tool {tool_name} with params {params}"

2. CALL the tool:
   - Use exact parameters specified in the step
   - Set timeout = 30_000 ms (30 seconds) per tool call

3. IF tool call succeeds:
   a. Parse the response (CSV or YAML depending on tool)
   b. Create one EvidenceEntry per significant finding:
      - evidence_id: generate using Evidence ID Generation rules
      - fact: extract the key data point (max 500 chars)
      - source_tool: the tool name
      - source_step: the current step_id
      - event_timestamp: extract from tool response if available, else null
      - collected_at: new Date().toISOString()
      - confidence: 1.0 (tool data is ground truth)
   c. Append all new EvidenceEntry objects to state.evidence_ledger
   d. Return the parsed tool response for the step to use

4. IF tool call fails (error, timeout, or empty response):
   a. Log: "Tool {tool_name} failed: {error_message}"
   b. Do NOT create any EvidenceEntry (no fake data)
   c. Record the failure: { tool: tool_name, error: error_message }
   d. Continue to next tool call in the step (do not abort the step)
   e. The step will handle degradation in its own logic
```

---

## LLM Call Protocol

Every LLM call in this spec follows this exact protocol:

```
1. BEFORE calling the LLM:
   - Assemble the full prompt (system + user) using the templates in this spec
   - Interpolate all variables (marked with {curly_braces} in templates)
   - Do NOT modify the prompt text beyond variable interpolation
   - Log: "Calling LLM for step {step_id}, model={model}, prompt_length={chars}"

2. CALL the LLM:
   - model: as specified in the step (default: sonnet for analysis, opus for reasoning)
   - temperature: 0.0 (deterministic — we want consistent outputs)
   - max_tokens: as specified in the step (default: 4096)
   - response_format: JSON (always — every LLM step outputs structured JSON)

3. IF LLM call succeeds:
   a. Parse the JSON response
   b. Validate against the step's OUTPUT schema
   c. IF schema validation fails:
      - This counts as a DOD failure (see step 5 below)
   d. IF schema validation passes:
      - Proceed to DOD validation

4. IF LLM call fails (error, timeout, malformed response):
   a. Retry ONCE with the same prompt
   b. IF retry also fails:
      - Mark step as FAILED
      - Write null to step output
      - Add step_id to state.steps_failed
      - Continue chain

5. DOD VALIDATION (after successful schema validation):
   a. Run every DOD check defined for this step
   b. IF all pass: step is SUCCESS
   c. IF any fail:
      - Collect all failure messages
      - Retry ONCE with DOD failures appended to the user prompt:
        "\n\nYour previous output failed validation:\n{failure_messages}\n\nFix these issues and try again."
      - IF retry passes DOD: step is SUCCESS
      - IF retry also fails DOD: mark step as FAILED
```

---

## Dependency Execution Order

```
The runner executes steps in this exact order.
Steps in the same parallel group execute simultaneously.
Steps separated by → execute sequentially (right depends on left).
⊕ means "wait for all parallel branches to complete."

1.1
  → PARALLEL GROUP 1: [1.2a, 1.2b, 1.2c, 1.2d, 1.2e, 1.2f]
  → ⊕ 1.3
  → 1.4
  → PARALLEL GROUP 2: [1.5b, 1.5c, 1.5d]
  → ⊕ 1.5e (DECISION GATE)

IF route = FAST_PATH:
  → PARALLEL GROUP 4: [3.1a, 3.1b, 3.1c, 3.1d, 3.1e, 3.1f]
  (skip 2.1 → 2.4 entirely)

IF route = STANDARD_PATH or CHAOTIC_PATH:
  → 2.1
  → PARALLEL GROUP 3: [2.2a, 2.2b, 2.2c, 2.2d]
  → ⊕ 2.3 (DECISION GATE — may loop once back to 2.2x)
  → 2.4
  → PARALLEL GROUP 4: [3.1a, 3.1b, 3.1c, 3.1d, 3.1e, 3.1f]

(all routes converge here)
  → ⊕ 3.2a
  → 3.2b
  → 3.3
  → 3.4 (DECISION GATE)
  → 3.5
  → PARALLEL GROUP 5: [4.1, 4.2, 4.4a, 4.4b]
  → (as soon as 4.1 completes) PARALLEL GROUP 6: [4.3a, 4.3b]
  → (wait for GROUP 5 + GROUP 6) 4.3c
  → 4.5a
  → 4.5b (FINAL)
```

---

# PHASE 1 — PERCEIVE

> 13 micro-steps. Cognitive goal: situation awareness.
> After this phase, we know WHAT is happening but not WHY.

---

## STEP 1.1 — Resolve Alert Identity

```
STEP_ID:  "1.1"
TYPE:     LLM+TOOLS
MODEL:    sonnet
TIMEOUT:  45_000 ms
MAX_TOKENS: 2048
```

### 1. READS

```
state.trigger   — the raw trigger input from the user
```

### 2. TOOL CALLS

The tool calls depend on which trigger fields are non-null.
Execute the applicable branch. If multiple fields are non-null,
execute ALL applicable tool calls (more data is better).

```
BRANCH A — monitor_id is non-null:
  CALL: monitor_detail
    PARAMS:
      monitor_id: state.trigger.monitor_id    (cast to number)
      detail: "detailed"
    EXPECT: YAML with monitor name, type, query, thresholds, tags, state

  THEN CALL: service_health
    PARAMS:
      service: extract service name from monitor tags (tag starting with "service:")
               IF no service tag found: skip this call
      environment: state.trigger.environment
      detail: "detailed"
    EXPECT: CSV with service health metrics

BRANCH B — service_name is non-null:
  CALL: service_health
    PARAMS:
      service: state.trigger.service_name
      environment: state.trigger.environment
      detail: "detailed"
    EXPECT: CSV with service health metrics

  CALL: monitor_list
    PARAMS:
      query: "service:{state.trigger.service_name}"
      limit: 10
      detail: "concise"
    EXPECT: CSV with related monitors (to find if any are alerting)

BRANCH C — only symptom is non-null (no monitor_id, no service_name):
  CALL: log_search
    PARAMS:
      query: state.trigger.symptom
      environment: state.trigger.environment
      timeframe: "1h"
      limit: 10
      detail: "concise"
    EXPECT: CSV with matching logs — extract service name from "service" column

  CALL: trace_search
    PARAMS:
      service: ""   (empty — search across all services)
      status: "error"
      timeframe: "1h"
      environment: state.trigger.environment
      limit: 10
    EXPECT: CSV with matching traces — extract service name from "service" column

  IF both log_search and trace_search return results:
    service_name = most frequent service name across both results
  IF only one returns results:
    service_name = most frequent service name from that result
  IF neither returns results:
    service_name = null (flag as "unresolved_service")
```

### 3. PROMPT

After tool calls complete, send the following prompt to the LLM:

**System prompt:**
```
You are the first step of an incident diagnosis chain. Your ONLY job is to
establish the identity of the alert: what fired, which service, which environment,
and whether the incident is ongoing or resolved.

You must output valid JSON matching the schema exactly. Do not add commentary.
Do not interpret the data. Do not hypothesize. Just identify the alert.
```

**User prompt:**
```
TRIGGER INPUT:
{JSON.stringify(state.trigger, null, 2)}

TOOL RESULTS:
{for each tool call result, include:}
[{tool_name}] → {tool_result_as_string}
{end for}

Based on the trigger and tool results, produce the alert identity.

Rules:
- service_name: the affected service. If trigger had service_name, use it.
  If extracted from monitor tags, use that. If extracted from log/trace search,
  use the most frequent. If none found, set to null.
- environment: from trigger. Default "production".
- incident_status: if trigger.status is "ongoing" or "resolved", use it.
  If "unknown": check monitor state — if alert/warn → "ongoing", if ok → "resolved",
  otherwise → "unknown".
- monitor_query: if monitor_id was given, extract the monitor's query string.
- monitor_thresholds: if monitor_id was given, extract the threshold values.
- symptom_text: always include — from trigger.symptom if given, else
  synthesize from monitor name/query.

For each data point you include, create an evidence entry with:
- evidence_id in format "E-1.1-{NNN}" starting at 001
- fact: the data point (max 500 chars)
- source_tool: which tool returned it
- event_timestamp: when the event occurred (from tool data), or null

Output JSON matching this exact schema:
{
  "service_name": string | null,
  "environment": "production" | "staging" | "development",
  "incident_status": "ongoing" | "resolved" | "unknown",
  "monitor_id": string | null,
  "monitor_name": string | null,
  "monitor_query": string | null,
  "monitor_thresholds": object | null,
  "symptom_text": string,
  "service_resolved_from": "trigger" | "monitor_tags" | "log_search" | "trace_search" | null,
  "evidence": [
    {
      "evidence_id": "E-1.1-001",
      "fact": string,
      "source_tool": string,
      "event_timestamp": string | null
    }
  ],
  "tool_failures": [
    { "tool": string, "error": string }
  ]
}
```

### 4. OUTPUT SCHEMA

```typescript
interface Step1_1Output {
  service_name: string | null;
  environment: "production" | "staging" | "development";
  incident_status: "ongoing" | "resolved" | "unknown";
  monitor_id: string | null;
  monitor_name: string | null;
  monitor_query: string | null;
  monitor_thresholds: Record<string, number> | null;
  symptom_text: string;
  service_resolved_from: "trigger" | "monitor_tags" | "log_search" | "trace_search" | null;
  lookback_minutes: number;      // from trigger, passed through for downstream use
  evidence: Array<{
    evidence_id: string;
    fact: string;
    source_tool: string;
    event_timestamp: string | null;
  }>;
  tool_failures: Array<{
    tool: string;
    error: string;
  }>;
}
```

### 5. EVIDENCE

```
For each item in output.evidence:
  Create an EvidenceEntry:
    evidence_id: item.evidence_id
    fact: item.fact
    source_tool: item.source_tool
    source_step: "1.1"
    event_timestamp: item.event_timestamp
    collected_at: now()
    confidence: 1.0
  Append to state.evidence_ledger
```

### 6. VALIDATION (DOD)

```
CHECK 1: output.symptom_text is non-empty string
  FAIL MESSAGE: "symptom_text must not be empty"

CHECK 2: output.environment is one of "production", "staging", "development"
  FAIL MESSAGE: "environment must be production, staging, or development"

CHECK 3: output.incident_status is one of "ongoing", "resolved", "unknown"
  FAIL MESSAGE: "incident_status must be ongoing, resolved, or unknown"

CHECK 4: output.evidence has at least 1 entry
  FAIL MESSAGE: "must have at least 1 evidence entry"

CHECK 5: every evidence entry has a non-empty fact
  FAIL MESSAGE: "every evidence entry must have a non-empty fact"

CHECK 6: every evidence_id matches pattern /^E-1\.1-\d{3}$/
  FAIL MESSAGE: "evidence_id must match pattern E-1.1-NNN"

CHECK 7: if state.trigger.monitor_id was non-null:
  output.monitor_query must be non-null
  FAIL MESSAGE: "monitor_query required when monitor_id was provided"

CHECK 8: if state.trigger.service_name was non-null:
  output.service_name must equal state.trigger.service_name
  FAIL MESSAGE: "service_name must match trigger when provided"

CHECK 9: output.service_resolved_from is non-null IF output.service_name is non-null
  FAIL MESSAGE: "service_resolved_from must indicate how service was identified"
```

### 7. ON FAILURE

```
IF all tool calls fail AND LLM output fails DOD after retry:
  output = {
    service_name: state.trigger.service_name,    // may be null
    environment: state.trigger.environment,
    incident_status: state.trigger.status,
    monitor_id: state.trigger.monitor_id,
    monitor_name: null,
    monitor_query: null,
    monitor_thresholds: null,
    symptom_text: state.trigger.symptom || "Alert triggered (details unavailable)",
    service_resolved_from: state.trigger.service_name ? "trigger" : null,
    lookback_minutes: state.trigger.lookback_minutes,
    evidence: [],
    tool_failures: [list of all tool failures]
  }
  Mark step as DEGRADED (not FAILED — we can still continue with trigger data)
```

### 8. WRITES

```
state.step_1_1 = output
state.steps_completed.push("1.1")
state.step_durations["1.1"] = elapsed_ms
IF any tool failures: state.steps_degraded.push("1.1")
```

---

## STEP 1.2a — Gather Metric Signals

```
STEP_ID:  "1.2a"
TYPE:     LLM+TOOLS
MODEL:    sonnet
TIMEOUT:  45_000 ms
MAX_TOKENS: 4096
DEPENDS:  1.1
PARALLEL: GROUP 1 (runs simultaneously with 1.2b, 1.2c, 1.2d, 1.2e, 1.2f)
```

### 1. READS

```
state.step_1_1.service_name       — the service to investigate
state.step_1_1.environment        — the environment
state.step_1_1.lookback_minutes   — how far back to look
```

### 2. TOOL CALLS

Execute ALL three tool calls. If service_name is null, skip this entire step
and write a degraded output immediately.

```
CALL 1: detect_anomalies
  PARAMS:
    service: state.step_1_1.service_name
    timeframe: map_lookback_to_timeframe(state.step_1_1.lookback_minutes)
    sensitivity: "medium"
    environment: state.step_1_1.environment
  EXPECT: CSV with timestamp, metric, actual_value, baseline_value, sigma_deviation, correlated_events

CALL 2: compare_periods
  PARAMS:
    service: state.step_1_1.service_name
    preset: "this_hour_vs_last_hour"
    environment: state.step_1_1.environment
  EXPECT: CSV with period_a_metrics, period_b_metrics, delta, pct_change

CALL 3: error_analysis
  PARAMS:
    service: state.step_1_1.service_name
    timeframe: map_lookback_to_timeframe(state.step_1_1.lookback_minutes)
    environment: state.step_1_1.environment
    severity: "all"
    detail: "detailed"
  EXPECT: CSV with error_group, status, count, first_seen, trend, correlated_deploy


HELPER — map_lookback_to_timeframe:
  lookback_minutes <= 5   → "5m"
  lookback_minutes <= 15  → "15m"
  lookback_minutes <= 60  → "1h"
  lookback_minutes <= 360 → "6h"
  lookback_minutes <= 1440 → "24h"
  lookback_minutes > 1440  → "7d"
```

### 3. PROMPT

**System prompt:**
```
You are a signal gathering step in an incident diagnosis chain. Your ONLY job
is to extract metric findings from tool results. You do NOT interpret.
You do NOT hypothesize. You extract facts and label each with an evidence_id.

Output valid JSON. No commentary.
```

**User prompt:**
```
SERVICE: {state.step_1_1.service_name}
ENVIRONMENT: {state.step_1_1.environment}
LOOKBACK: {state.step_1_1.lookback_minutes} minutes

TOOL RESULTS:

[detect_anomalies] →
{detect_anomalies_result OR "TOOL FAILED: {error}"}

[compare_periods] →
{compare_periods_result OR "TOOL FAILED: {error}"}

[error_analysis] →
{error_analysis_result OR "TOOL FAILED: {error}"}

Extract up to 15 metric findings, sorted by severity/deviation magnitude
(most significant first). For each finding, create an evidence entry.

If a tool failed, skip it. If ALL tools failed, set degraded=true.

Output JSON:
{
  "degraded": boolean,
  "degraded_reason": string | null,
  "findings": [
    {
      "evidence_id": "E-1.2a-001",
      "metric_name": string,
      "current_value": string,
      "baseline_value": string,
      "delta": string,
      "delta_pct": string,
      "sigma_deviation": number | null,
      "source_tool": "detect_anomalies" | "compare_periods" | "error_analysis",
      "event_timestamp": string | null,
      "severity": "critical" | "high" | "medium" | "low"
    }
  ],
  "tools_succeeded": string[],
  "tools_failed": string[]
}

Maximum 15 findings. Sort by: critical first, then high, then by
absolute delta_pct descending.
```

### 4. OUTPUT SCHEMA

```typescript
interface Step1_2aOutput {
  degraded: boolean;
  degraded_reason: string | null;
  findings: Array<{
    evidence_id: string;           // E-1.2a-NNN
    metric_name: string;
    current_value: string;
    baseline_value: string;
    delta: string;
    delta_pct: string;
    sigma_deviation: number | null;
    source_tool: string;
    event_timestamp: string | null;
    severity: "critical" | "high" | "medium" | "low";
  }>;
  tools_succeeded: string[];
  tools_failed: string[];
}
```

### 5. EVIDENCE

```
For each item in output.findings:
  Create an EvidenceEntry:
    evidence_id: item.evidence_id
    fact: "{item.metric_name}: {item.current_value} (baseline: {item.baseline_value}, delta: {item.delta_pct})"
    source_tool: item.source_tool
    source_step: "1.2a"
    event_timestamp: item.event_timestamp
    collected_at: now()
    confidence: 1.0
  Append to state.evidence_ledger
```

### 6. VALIDATION (DOD)

```
CHECK 1: if degraded == false, findings has at least 1 entry
  FAIL MESSAGE: "non-degraded step must have at least 1 finding"

CHECK 2: every evidence_id matches pattern /^E-1\.2a-\d{3}$/
  FAIL MESSAGE: "evidence_id must match pattern E-1.2a-NNN"

CHECK 3: every finding has non-empty metric_name, current_value, baseline_value
  FAIL MESSAGE: "every finding must have metric_name, current_value, baseline_value"

CHECK 4: findings.length <= 15
  FAIL MESSAGE: "maximum 15 findings (truncation rule)"

CHECK 5: tools_succeeded.length + tools_failed.length == 3
  FAIL MESSAGE: "must account for all 3 tools"

CHECK 6: if tools_failed.length == 3, degraded must be true
  FAIL MESSAGE: "all tools failed but degraded is false"
```

### 7. ON FAILURE

```
IF service_name is null:
  output = { degraded: true, degraded_reason: "no service identified in step 1.1",
             findings: [], tools_succeeded: [], tools_failed: [] }
  Mark step as DEGRADED

IF LLM fails after retry:
  output = { degraded: true, degraded_reason: "LLM extraction failed",
             findings: [], tools_succeeded: [], tools_failed: [all 3 tools] }
  Mark step as FAILED
```

### 8. WRITES

```
state.step_1_2a = output
state.steps_completed.push("1.2a")
state.step_durations["1.2a"] = elapsed_ms
IF output.degraded: state.steps_degraded.push("1.2a")
```

---

## STEP 1.2b — Gather Log Signals

```
STEP_ID:  "1.2b"
TYPE:     LLM+TOOLS
MODEL:    sonnet
TIMEOUT:  45_000 ms
MAX_TOKENS: 4096
DEPENDS:  1.1
PARALLEL: GROUP 1
```

### 1. READS

```
state.step_1_1.service_name
state.step_1_1.environment
state.step_1_1.lookback_minutes
```

### 2. TOOL CALLS

If service_name is null, skip this step (degraded output).

```
CALL 1: log_errors
  PARAMS:
    service: state.step_1_1.service_name
    environment: state.step_1_1.environment
    timeframe: map_lookback_to_timeframe(state.step_1_1.lookback_minutes)
    detail: "detailed"
  EXPECT: CSV with timestamp, source, message, error_kind

CALL 2: log_patterns
  PARAMS:
    service: state.step_1_1.service_name
    environment: state.step_1_1.environment
    timeframe: map_lookback_to_timeframe(state.step_1_1.lookback_minutes)
    detail: "detailed"
  EXPECT: CSV with pattern, count, pct_of_total, sample_message

CALL 3: log_anomalies
  PARAMS:
    service: state.step_1_1.service_name
    environment: state.step_1_1.environment
    timeframe: map_lookback_to_timeframe(state.step_1_1.lookback_minutes)
    detail: "detailed"
  EXPECT: CSV with pattern, current_count, baseline_count, change_pct, status
```

### 3. PROMPT

**System prompt:**
```
You are a signal gathering step in an incident diagnosis chain. Your ONLY job
is to extract log findings from tool results. You do NOT interpret.
You do NOT hypothesize. You extract facts and label each with an evidence_id.

Output valid JSON. No commentary.
```

**User prompt:**
```
SERVICE: {state.step_1_1.service_name}
ENVIRONMENT: {state.step_1_1.environment}
LOOKBACK: {state.step_1_1.lookback_minutes} minutes

TOOL RESULTS:

[log_errors] →
{log_errors_result OR "TOOL FAILED: {error}"}

[log_patterns] →
{log_patterns_result OR "TOOL FAILED: {error}"}

[log_anomalies] →
{log_anomalies_result OR "TOOL FAILED: {error}"}

Extract up to 20 log findings, sorted by count (most frequent first).
Truncate individual messages to 200 characters maximum.
For each finding, create an evidence entry.

If a tool failed, skip it. If ALL tools failed, set degraded=true.

Output JSON:
{
  "degraded": boolean,
  "degraded_reason": string | null,
  "findings": [
    {
      "evidence_id": "E-1.2b-001",
      "message": string,
      "count": number,
      "first_seen": string | null,
      "last_seen": string | null,
      "pattern": string | null,
      "anomaly_status": "spike" | "drop" | "new" | "stable" | null,
      "change_pct": string | null,
      "source_tool": "log_errors" | "log_patterns" | "log_anomalies",
      "event_timestamp": string | null
    }
  ],
  "dominant_pattern": string | null,
  "tools_succeeded": string[],
  "tools_failed": string[]
}

Maximum 20 findings. Messages truncated to 200 chars.
dominant_pattern = the single most frequent error pattern (if one dominates with > 50% of errors).
```

### 4. OUTPUT SCHEMA

```typescript
interface Step1_2bOutput {
  degraded: boolean;
  degraded_reason: string | null;
  findings: Array<{
    evidence_id: string;
    message: string;             // max 200 chars
    count: number;
    first_seen: string | null;
    last_seen: string | null;
    pattern: string | null;
    anomaly_status: "spike" | "drop" | "new" | "stable" | null;
    change_pct: string | null;
    source_tool: string;
    event_timestamp: string | null;
  }>;
  dominant_pattern: string | null;
  tools_succeeded: string[];
  tools_failed: string[];
}
```

### 5. EVIDENCE

```
For each item in output.findings:
  Create an EvidenceEntry:
    evidence_id: item.evidence_id
    fact: "Log: {item.message} (count: {item.count}{', anomaly: ' + item.anomaly_status if non-null})"
    source_tool: item.source_tool
    source_step: "1.2b"
    event_timestamp: item.event_timestamp
    collected_at: now()
    confidence: 1.0
  Append to state.evidence_ledger
```

### 6. VALIDATION (DOD)

```
CHECK 1: if degraded == false, findings has at least 1 entry
  FAIL MESSAGE: "non-degraded step must have at least 1 finding"

CHECK 2: every evidence_id matches pattern /^E-1\.2b-\d{3}$/
  FAIL MESSAGE: "evidence_id must match pattern E-1.2b-NNN"

CHECK 3: every finding has non-empty message
  FAIL MESSAGE: "every finding must have a message"

CHECK 4: every finding.message.length <= 200
  FAIL MESSAGE: "messages must be truncated to 200 chars"

CHECK 5: findings.length <= 20
  FAIL MESSAGE: "maximum 20 findings (truncation rule)"
```

### 7. ON FAILURE

```
Same pattern as 1.2a — degraded output with empty findings.
```

### 8. WRITES

```
state.step_1_2b = output
state.steps_completed.push("1.2b")
state.step_durations["1.2b"] = elapsed_ms
IF output.degraded: state.steps_degraded.push("1.2b")
```

---

## STEP 1.2c — Gather Trace Signals

```
STEP_ID:  "1.2c"
TYPE:     LLM+TOOLS
MODEL:    sonnet
TIMEOUT:  45_000 ms
MAX_TOKENS: 4096
DEPENDS:  1.1
PARALLEL: GROUP 1
```

### 1. READS

```
state.step_1_1.service_name
state.step_1_1.environment
state.step_1_1.lookback_minutes
```

### 2. TOOL CALLS

If service_name is null, skip this step (degraded output).

```
CALL 1: trace_errors
  PARAMS:
    service: state.step_1_1.service_name
    timeframe: map_lookback_to_timeframe(state.step_1_1.lookback_minutes)
    environment: state.step_1_1.environment
    detail: "detailed"
  EXPECT: CSV with trace_id, resource, error_type, error_message, timestamp, duration_ms

CALL 2: latency_breakdown
  PARAMS:
    service: state.step_1_1.service_name
    timeframe: map_lookback_to_timeframe(state.step_1_1.lookback_minutes)
    environment: state.step_1_1.environment
    detail: "detailed"
  EXPECT: YAML with per-type breakdown (db, http, cache, custom)

CALL 3: p99_deep_dive
  PARAMS:
    service: state.step_1_1.service_name
    timeframe: map_lookback_to_timeframe(state.step_1_1.lookback_minutes)
    environment: state.step_1_1.environment
    detail: "detailed"
  EXPECT: CSV with resource, p99_ms, p50_ms, p99_p50_ratio, contribution_pct

CALL 4: slow_db_queries
  PARAMS:
    service: state.step_1_1.service_name
    timeframe: map_lookback_to_timeframe(state.step_1_1.lookback_minutes)
    environment: state.step_1_1.environment
    detail: "concise"
  EXPECT: CSV with trace_id, db_type, query_summary, duration_ms, timestamp
```

### 3. PROMPT

**System prompt:**
```
You are a signal gathering step in an incident diagnosis chain. Your ONLY job
is to extract trace/APM findings from tool results. You do NOT interpret.
You do NOT hypothesize. You extract facts and label each with an evidence_id.

Output valid JSON. No commentary.
```

**User prompt:**
```
SERVICE: {state.step_1_1.service_name}
ENVIRONMENT: {state.step_1_1.environment}
LOOKBACK: {state.step_1_1.lookback_minutes} minutes

TOOL RESULTS:

[trace_errors] →
{trace_errors_result OR "TOOL FAILED: {error}"}

[latency_breakdown] →
{latency_breakdown_result OR "TOOL FAILED: {error}"}

[p99_deep_dive] →
{p99_deep_dive_result OR "TOOL FAILED: {error}"}

[slow_db_queries] →
{slow_db_queries_result OR "TOOL FAILED: {error}"}

Extract trace findings in two categories:

1. Error findings (from trace_errors): up to 10 error types with count and sample trace_id
2. Latency findings (from latency_breakdown, p99_deep_dive, slow_db_queries):
   component-level breakdown with percentages, bottleneck identification

For each finding, create an evidence entry.

Output JSON:
{
  "degraded": boolean,
  "degraded_reason": string | null,
  "error_findings": [
    {
      "evidence_id": "E-1.2c-001",
      "error_type": string,
      "error_message": string,
      "count": number,
      "sample_trace_id": string | null,
      "resource": string,
      "source_tool": "trace_errors",
      "event_timestamp": string | null
    }
  ],
  "latency_findings": [
    {
      "evidence_id": "E-1.2c-011",
      "component": string,
      "avg_duration_ms": number,
      "pct_of_total": number,
      "is_bottleneck": boolean,
      "source_tool": string,
      "detail": string
    }
  ],
  "bottleneck": string | null,
  "tools_succeeded": string[],
  "tools_failed": string[]
}

Max 10 error findings. Max 5 latency components (top by pct_of_total).
bottleneck = the component with highest pct_of_total, or null if no latency issues.
```

### 4. OUTPUT SCHEMA

```typescript
interface Step1_2cOutput {
  degraded: boolean;
  degraded_reason: string | null;
  error_findings: Array<{
    evidence_id: string;
    error_type: string;
    error_message: string;
    count: number;
    sample_trace_id: string | null;
    resource: string;
    source_tool: string;
    event_timestamp: string | null;
  }>;
  latency_findings: Array<{
    evidence_id: string;
    component: string;
    avg_duration_ms: number;
    pct_of_total: number;
    is_bottleneck: boolean;
    source_tool: string;
    detail: string;
  }>;
  bottleneck: string | null;
  tools_succeeded: string[];
  tools_failed: string[];
}
```

### 5. EVIDENCE

```
For each item in output.error_findings:
  Create EvidenceEntry:
    evidence_id: item.evidence_id
    fact: "Trace error: {item.error_type} on {item.resource} (count: {item.count}, sample: {item.sample_trace_id})"
    source_tool: "trace_errors"
    source_step: "1.2c"
    event_timestamp: item.event_timestamp
    collected_at: now()
    confidence: 1.0

For each item in output.latency_findings:
  Create EvidenceEntry:
    evidence_id: item.evidence_id
    fact: "Latency: {item.component} avg {item.avg_duration_ms}ms ({item.pct_of_total}% of total){' — BOTTLENECK' if is_bottleneck}"
    source_tool: item.source_tool
    source_step: "1.2c"
    event_timestamp: null
    collected_at: now()
    confidence: 1.0

Append all to state.evidence_ledger
```

### 6. VALIDATION (DOD)

```
CHECK 1: if degraded == false, error_findings.length + latency_findings.length >= 1
  FAIL MESSAGE: "non-degraded step must have at least 1 finding"

CHECK 2: every evidence_id matches pattern /^E-1\.2c-\d{3}$/
  FAIL MESSAGE: "evidence_id must match pattern E-1.2c-NNN"

CHECK 3: error_findings.length <= 10
  FAIL MESSAGE: "maximum 10 error findings"

CHECK 4: latency_findings.length <= 5
  FAIL MESSAGE: "maximum 5 latency components"

CHECK 5: if any latency_finding has is_bottleneck == true, bottleneck must be non-null
  FAIL MESSAGE: "bottleneck must be set when a bottleneck finding exists"
```

### 7. ON FAILURE

```
Same pattern — degraded output with empty findings arrays.
```

### 8. WRITES

```
state.step_1_2c = output
state.steps_completed.push("1.2c")
state.step_durations["1.2c"] = elapsed_ms
IF output.degraded: state.steps_degraded.push("1.2c")
```

---

## STEP 1.2d — Gather Recent Changes

```
STEP_ID:  "1.2d"
TYPE:     LLM+TOOLS
MODEL:    sonnet
TIMEOUT:  45_000 ms
MAX_TOKENS: 4096
DEPENDS:  1.1
PARALLEL: GROUP 1
```

### 1. READS

```
state.step_1_1.service_name
state.step_1_1.environment
```

### 2. TOOL CALLS

If service_name is null, skip this step (degraded output).

Note: changes lookback is always 2h (wider window to catch root cause deploys).

```
CALL 1: what_changed
  PARAMS:
    service: state.step_1_1.service_name
    timeframe: "6h"
    environment: state.step_1_1.environment
    detail: "detailed"
  EXPECT: CSV with timestamp, type, description, correlation

CALL 2: deploy_impact
  PARAMS:
    service: state.step_1_1.service_name
    timeframe: "3h"
    environment: state.step_1_1.environment
    detail: "detailed"
  EXPECT: CSV with before_period, after_period, delta metrics
  NOTE: This tool may return no data if no deploys found. That's OK.
```

### 3. PROMPT

**System prompt:**
```
You are a signal gathering step in an incident diagnosis chain. Your ONLY job
is to extract change events from tool results. You do NOT interpret.
You do NOT hypothesize. You extract facts and label each with an evidence_id.

IMPORTANT: If no changes are found, that is a SIGNIFICANT finding.
Explicitly state "no changes found in window" — this is as important as finding a change.

Output valid JSON. No commentary.
```

**User prompt:**
```
SERVICE: {state.step_1_1.service_name}
ENVIRONMENT: {state.step_1_1.environment}

TOOL RESULTS:

[what_changed] →
{what_changed_result OR "TOOL FAILED: {error}"}

[deploy_impact] →
{deploy_impact_result OR "TOOL FAILED: {error}"}

Extract all change events found, sorted chronologically (most recent first).
For each change that has deploy_impact data, include the before/after metrics.

If NO changes were found (both tools returned empty or only OK results),
create a single finding with type "NO_CHANGES" — this is an important negative.

Output JSON:
{
  "degraded": boolean,
  "degraded_reason": string | null,
  "changes_found": boolean,
  "findings": [
    {
      "evidence_id": "E-1.2d-001",
      "type": "deploy" | "config" | "infra" | "scaling" | "NO_CHANGES",
      "description": string,
      "timestamp": string,
      "deploy_id": string | null,
      "impact": {
        "error_rate_before": string | null,
        "error_rate_after": string | null,
        "latency_before": string | null,
        "latency_after": string | null,
        "delta_summary": string | null
      } | null,
      "source_tool": "what_changed" | "deploy_impact",
      "event_timestamp": string
    }
  ],
  "tools_succeeded": string[],
  "tools_failed": string[]
}
```

### 4. OUTPUT SCHEMA

```typescript
interface Step1_2dOutput {
  degraded: boolean;
  degraded_reason: string | null;
  changes_found: boolean;
  findings: Array<{
    evidence_id: string;
    type: "deploy" | "config" | "infra" | "scaling" | "NO_CHANGES";
    description: string;
    timestamp: string;
    deploy_id: string | null;
    impact: {
      error_rate_before: string | null;
      error_rate_after: string | null;
      latency_before: string | null;
      latency_after: string | null;
      delta_summary: string | null;
    } | null;
    source_tool: string;
    event_timestamp: string;
  }>;
  tools_succeeded: string[];
  tools_failed: string[];
}
```

### 5. EVIDENCE

```
For each item in output.findings:
  Create EvidenceEntry:
    evidence_id: item.evidence_id
    fact: if item.type == "NO_CHANGES":
            "No changes found in 6h window for {service_name}"
          else:
            "Change: {item.type} — {item.description} at {item.timestamp}{' — impact: ' + item.impact.delta_summary if impact}"
    source_tool: item.source_tool
    source_step: "1.2d"
    event_timestamp: item.event_timestamp
    collected_at: now()
    confidence: 1.0
  Append to state.evidence_ledger
```

### 6. VALIDATION (DOD)

```
CHECK 1: findings has at least 1 entry (even if NO_CHANGES)
  FAIL MESSAGE: "must have at least 1 finding (NO_CHANGES counts)"

CHECK 2: every evidence_id matches pattern /^E-1\.2d-\d{3}$/
  FAIL MESSAGE: "evidence_id must match pattern E-1.2d-NNN"

CHECK 3: if changes_found == false, there must be exactly 1 finding with type "NO_CHANGES"
  FAIL MESSAGE: "when no changes found, must have a NO_CHANGES finding"

CHECK 4: if changes_found == true, no finding should have type "NO_CHANGES"
  FAIL MESSAGE: "cannot have NO_CHANGES finding when changes_found is true"

CHECK 5: every finding has non-empty description
  FAIL MESSAGE: "every finding must have a description"
```

### 7. ON FAILURE

```
Same pattern — degraded output.
```

### 8. WRITES

```
state.step_1_2d = output
state.steps_completed.push("1.2d")
state.step_durations["1.2d"] = elapsed_ms
IF output.degraded: state.steps_degraded.push("1.2d")
```

---

## STEP 1.2e — Gather Monitor & SLO State

```
STEP_ID:  "1.2e"
TYPE:     LLM+TOOLS
MODEL:    sonnet
TIMEOUT:  45_000 ms
MAX_TOKENS: 4096
DEPENDS:  1.1
PARALLEL: GROUP 1
```

### 1. READS

```
state.step_1_1.service_name
state.step_1_1.environment
```

### 2. TOOL CALLS

If service_name is null, skip this step (degraded output).

```
CALL 1: monitor_list
  PARAMS:
    query: "service:{state.step_1_1.service_name}"
    limit: 30
    detail: "concise"
  EXPECT: CSV with id, name, type, status, tags, creator_email, modified_ts

CALL 2: slo_status
  PARAMS:
    service: state.step_1_1.service_name
    timeframe: "30d"
    environment: state.step_1_1.environment
  EXPECT: CSV with slo_name, target_pct, current_pct, error_budget_pct, burn_rate, status
```

### 3. PROMPT

**System prompt:**
```
You are a signal gathering step in an incident diagnosis chain. Your ONLY job
is to extract monitor and SLO state from tool results. You do NOT interpret.
You do NOT hypothesize. You extract facts and label each with an evidence_id.

IMPORTANT: Only include TRIGGERED or WARN monitors. Skip OK monitors entirely.
Include ALL SLOs regardless of status.

Output valid JSON. No commentary.
```

**User prompt:**
```
SERVICE: {state.step_1_1.service_name}
ENVIRONMENT: {state.step_1_1.environment}

TOOL RESULTS:

[monitor_list] →
{monitor_list_result OR "TOOL FAILED: {error}"}

[slo_status] →
{slo_status_result OR "TOOL FAILED: {error}"}

Extract:
1. All monitors with status "alert" or "warn" (SKIP "ok" and "no_data")
2. ALL SLOs regardless of status

For monitors, include the monitor_id (we need it later for tuning recommendations).

Output JSON:
{
  "degraded": boolean,
  "degraded_reason": string | null,
  "monitor_summary": {
    "total_monitors": number,
    "in_alert": number,
    "in_warn": number,
    "in_ok": number,
    "in_no_data": number
  },
  "alerting_monitors": [
    {
      "evidence_id": "E-1.2e-001",
      "monitor_id": number,
      "monitor_name": string,
      "monitor_type": string,
      "status": "alert" | "warn",
      "source_tool": "monitor_list"
    }
  ],
  "slo_findings": [
    {
      "evidence_id": "E-1.2e-010",
      "slo_name": string,
      "target_pct": number,
      "current_pct": number,
      "error_budget_remaining_pct": number,
      "burn_rate": number,
      "status": string,
      "is_burning": boolean,
      "source_tool": "slo_status"
    }
  ],
  "tools_succeeded": string[],
  "tools_failed": string[]
}

is_burning = true if burn_rate > 1.0 (consuming error budget faster than sustainable).
```

### 4. OUTPUT SCHEMA

```typescript
interface Step1_2eOutput {
  degraded: boolean;
  degraded_reason: string | null;
  monitor_summary: {
    total_monitors: number;
    in_alert: number;
    in_warn: number;
    in_ok: number;
    in_no_data: number;
  };
  alerting_monitors: Array<{
    evidence_id: string;
    monitor_id: number;
    monitor_name: string;
    monitor_type: string;
    status: "alert" | "warn";
    source_tool: string;
  }>;
  slo_findings: Array<{
    evidence_id: string;
    slo_name: string;
    target_pct: number;
    current_pct: number;
    error_budget_remaining_pct: number;
    burn_rate: number;
    status: string;
    is_burning: boolean;
    source_tool: string;
  }>;
  tools_succeeded: string[];
  tools_failed: string[];
}
```

### 5. EVIDENCE

```
For each item in output.alerting_monitors:
  Create EvidenceEntry:
    evidence_id: item.evidence_id
    fact: "Monitor {item.monitor_name} (ID: {item.monitor_id}) in {item.status}"
    source_tool: "monitor_list"
    source_step: "1.2e"
    event_timestamp: null
    collected_at: now()
    confidence: 1.0

For each item in output.slo_findings:
  Create EvidenceEntry:
    evidence_id: item.evidence_id
    fact: "SLO {item.slo_name}: {item.current_pct}% (target: {item.target_pct}%), budget remaining: {item.error_budget_remaining_pct}%, burn rate: {item.burn_rate}"
    source_tool: "slo_status"
    source_step: "1.2e"
    event_timestamp: null
    collected_at: now()
    confidence: 1.0

Append all to state.evidence_ledger
```

### 6. VALIDATION (DOD)

```
CHECK 1: monitor_summary has all 4 fields as numbers >= 0
  FAIL MESSAGE: "monitor_summary must have all count fields"

CHECK 2: alerting_monitors only contains status "alert" or "warn"
  FAIL MESSAGE: "alerting_monitors must only contain alert/warn monitors"

CHECK 3: every evidence_id matches pattern /^E-1\.2e-\d{3}$/
  FAIL MESSAGE: "evidence_id must match pattern E-1.2e-NNN"

CHECK 4: every slo_finding has target_pct and current_pct as numbers
  FAIL MESSAGE: "SLO findings must have numeric target_pct and current_pct"

CHECK 5: every slo_finding.is_burning == (slo_finding.burn_rate > 1.0)
  FAIL MESSAGE: "is_burning must match burn_rate > 1.0"
```

### 7. ON FAILURE

```
Same pattern — degraded output.
```

### 8. WRITES

```
state.step_1_2e = output
state.steps_completed.push("1.2e")
state.step_durations["1.2e"] = elapsed_ms
IF output.degraded: state.steps_degraded.push("1.2e")
```

---

## STEP 1.2f — Gather Dependency Signals

```
STEP_ID:  "1.2f"
TYPE:     LLM+TOOLS
MODEL:    sonnet
TIMEOUT:  45_000 ms
MAX_TOKENS: 4096
DEPENDS:  1.1
PARALLEL: GROUP 1
```

### 1. READS

```
state.step_1_1.service_name
state.step_1_1.environment
```

### 2. TOOL CALLS

If service_name is null, skip this step (degraded output).

```
CALL 1: dependency_map
  PARAMS:
    service: state.step_1_1.service_name
    depth: 1
    environment: state.step_1_1.environment
    include_health: true
  EXPECT: YAML with nodes (service, resource, duration, status) and edges (from, to, call_count)

CALL 2: external_calls
  PARAMS:
    service: state.step_1_1.service_name
    timeframe: map_lookback_to_timeframe(state.step_1_1.lookback_minutes)
    environment: state.step_1_1.environment
    detail: "detailed"
  EXPECT: CSV with host, requests, avg_latency_ms, error_rate_pct
```

### 3. PROMPT

**System prompt:**
```
You are a signal gathering step in an incident diagnosis chain. Your ONLY job
is to extract dependency health signals from tool results. You do NOT interpret.
You do NOT hypothesize. You extract facts and label each with an evidence_id.

IMPORTANT: If an upstream dependency is unhealthy, flag it PROMINENTLY.
~30% of incidents are caused by upstream failures. This is critical data.
If ALL dependencies are healthy, state that explicitly — it's an important negative.

Output valid JSON. No commentary.
```

**User prompt:**
```
SERVICE: {state.step_1_1.service_name}
ENVIRONMENT: {state.step_1_1.environment}

TOOL RESULTS:

[dependency_map] →
{dependency_map_result OR "TOOL FAILED: {error}"}

[external_calls] →
{external_calls_result OR "TOOL FAILED: {error}"}

Extract dependency findings. Max 10 dependencies (1 hop only).

For each dependency, determine health:
- healthy: error_rate < 1% AND latency normal
- degraded: error_rate 1-10% OR latency elevated
- unhealthy: error_rate > 10% OR dependency down

Output JSON:
{
  "degraded": boolean,
  "degraded_reason": string | null,
  "all_dependencies_healthy": boolean,
  "findings": [
    {
      "evidence_id": "E-1.2f-001",
      "dependency_name": string,
      "direction": "upstream" | "downstream",
      "health": "healthy" | "degraded" | "unhealthy",
      "error_rate_pct": number | null,
      "avg_latency_ms": number | null,
      "call_count": number | null,
      "detail": string,
      "source_tool": "dependency_map" | "external_calls",
      "is_external": boolean
    }
  ],
  "unhealthy_upstream_count": number,
  "tools_succeeded": string[],
  "tools_failed": string[]
}

all_dependencies_healthy = true only if ALL findings have health == "healthy".
```

### 4. OUTPUT SCHEMA

```typescript
interface Step1_2fOutput {
  degraded: boolean;
  degraded_reason: string | null;
  all_dependencies_healthy: boolean;
  findings: Array<{
    evidence_id: string;
    dependency_name: string;
    direction: "upstream" | "downstream";
    health: "healthy" | "degraded" | "unhealthy";
    error_rate_pct: number | null;
    avg_latency_ms: number | null;
    call_count: number | null;
    detail: string;
    source_tool: string;
    is_external: boolean;
  }>;
  unhealthy_upstream_count: number;
  tools_succeeded: string[];
  tools_failed: string[];
}
```

### 5. EVIDENCE

```
For each item in output.findings:
  Create EvidenceEntry:
    evidence_id: item.evidence_id
    fact: "Dependency {item.dependency_name} ({item.direction}): {item.health}{' — error_rate: ' + item.error_rate_pct + '%' if error_rate_pct}{' — latency: ' + item.avg_latency_ms + 'ms' if avg_latency_ms}"
    source_tool: item.source_tool
    source_step: "1.2f"
    event_timestamp: null
    collected_at: now()
    confidence: 1.0
  Append to state.evidence_ledger
```

### 6. VALIDATION (DOD)

```
CHECK 1: findings.length <= 10
  FAIL MESSAGE: "maximum 10 dependencies"

CHECK 2: every evidence_id matches pattern /^E-1\.2f-\d{3}$/
  FAIL MESSAGE: "evidence_id must match pattern E-1.2f-NNN"

CHECK 3: all_dependencies_healthy == (every finding.health == "healthy")
  FAIL MESSAGE: "all_dependencies_healthy must match actual findings"

CHECK 4: unhealthy_upstream_count == count of findings where direction="upstream" AND health="unhealthy"
  FAIL MESSAGE: "unhealthy_upstream_count must match actual count"

CHECK 5: if degraded == false AND tools_succeeded.length > 0, findings has at least 1 entry
  FAIL MESSAGE: "non-degraded step with successful tools must have findings"
```

### 7. ON FAILURE

```
Same pattern — degraded output.
```

### 8. WRITES

```
state.step_1_2f = output
state.steps_completed.push("1.2f")
state.step_durations["1.2f"] = elapsed_ms
IF output.degraded: state.steps_degraded.push("1.2f")
```

---

## STEP 1.3 — Compile Signal Summary

```
STEP_ID:  "1.3"
TYPE:     CODE (no LLM — deterministic)
TIMEOUT:  5_000 ms (fast — just data merging)
DEPENDS:  1.2a, 1.2b, 1.2c, 1.2d, 1.2e, 1.2f (JOIN — wait for ALL)
```

### 1. READS

```
state.step_1_2a
state.step_1_2b
state.step_1_2c
state.step_1_2d
state.step_1_2e
state.step_1_2f
```

### 2. ALGORITHM (pseudocode — implement exactly)

```python
def execute_step_1_3(state):
    # 1. Count degraded sources
    gather_steps = ["1.2a", "1.2b", "1.2c", "1.2d", "1.2e", "1.2f"]
    step_outputs = {
        "1.2a": state.step_1_2a,
        "1.2b": state.step_1_2b,
        "1.2c": state.step_1_2c,
        "1.2d": state.step_1_2d,
        "1.2e": state.step_1_2e,
        "1.2f": state.step_1_2f,
    }

    source_labels = {
        "1.2a": "metrics",
        "1.2b": "logs",
        "1.2c": "traces",
        "1.2d": "changes",
        "1.2e": "monitors",
        "1.2f": "dependencies",
    }

    # 2. Determine which sources are healthy, degraded, or failed
    healthy_sources = []
    degraded_sources = []
    failed_sources = []

    for step_id in gather_steps:
        output = step_outputs[step_id]
        if output is None:
            failed_sources.append(source_labels[step_id])
        elif output.degraded:
            degraded_sources.append(source_labels[step_id])
        else:
            healthy_sources.append(source_labels[step_id])

    # 3. Calculate degradation factor and confidence cap
    failed_count = len(failed_sources) + len(degraded_sources)
    degradation_factor = failed_count / 6.0

    if failed_count == 0:
        confidence_cap = 1.0
    elif failed_count == 1:
        confidence_cap = 0.85
    elif failed_count == 2:
        confidence_cap = 0.70
    else:
        confidence_cap = 0.55

    # 4. Compile signal sections (mechanical merge — no interpretation)
    metrics_section = None
    if state.step_1_2a and not state.step_1_2a.degraded:
        metrics_section = {
            "findings": state.step_1_2a.findings,
            "count": len(state.step_1_2a.findings)
        }

    logs_section = None
    if state.step_1_2b and not state.step_1_2b.degraded:
        logs_section = {
            "findings": state.step_1_2b.findings,
            "dominant_pattern": state.step_1_2b.dominant_pattern,
            "count": len(state.step_1_2b.findings)
        }

    traces_section = None
    if state.step_1_2c and not state.step_1_2c.degraded:
        traces_section = {
            "error_findings": state.step_1_2c.error_findings,
            "latency_findings": state.step_1_2c.latency_findings,
            "bottleneck": state.step_1_2c.bottleneck,
            "count": len(state.step_1_2c.error_findings) + len(state.step_1_2c.latency_findings)
        }

    changes_section = None
    if state.step_1_2d and not state.step_1_2d.degraded:
        changes_section = {
            "changes_found": state.step_1_2d.changes_found,
            "findings": state.step_1_2d.findings,
            "count": len(state.step_1_2d.findings)
        }

    monitors_section = None
    if state.step_1_2e and not state.step_1_2e.degraded:
        monitors_section = {
            "monitor_summary": state.step_1_2e.monitor_summary,
            "alerting_monitors": state.step_1_2e.alerting_monitors,
            "slo_findings": state.step_1_2e.slo_findings
        }

    dependencies_section = None
    if state.step_1_2f and not state.step_1_2f.degraded:
        dependencies_section = {
            "all_dependencies_healthy": state.step_1_2f.all_dependencies_healthy,
            "findings": state.step_1_2f.findings,
            "unhealthy_upstream_count": state.step_1_2f.unhealthy_upstream_count
        }

    # 5. Count total evidence entries
    total_evidence_ids = len([e for e in state.evidence_ledger if e.source_step.startswith("1.")])

    # 6. Assemble output
    return {
        "service_name": state.step_1_1.service_name,
        "environment": state.step_1_1.environment,
        "incident_status": state.step_1_1.incident_status,
        "lookback_minutes": state.step_1_1.lookback_minutes,
        "healthy_sources": healthy_sources,
        "degraded_sources": degraded_sources,
        "failed_sources": failed_sources,
        "degradation_factor": round(degradation_factor, 2),
        "confidence_cap": confidence_cap,
        "total_evidence_ids": total_evidence_ids,
        "metrics": metrics_section,
        "logs": logs_section,
        "traces": traces_section,
        "changes": changes_section,
        "monitors": monitors_section,
        "dependencies": dependencies_section,
    }
```

### 3. OUTPUT SCHEMA

```typescript
interface Step1_3Output {
  service_name: string | null;
  environment: string;
  incident_status: string;
  lookback_minutes: number;
  healthy_sources: string[];          // e.g. ["metrics", "logs", "traces"]
  degraded_sources: string[];         // e.g. ["changes"]
  failed_sources: string[];           // e.g. ["dependencies"]
  degradation_factor: number;         // 0.0 to 1.0
  confidence_cap: number;             // 1.0, 0.85, 0.70, or 0.55
  total_evidence_ids: number;
  metrics: { findings: array; count: number } | null;
  logs: { findings: array; dominant_pattern: string | null; count: number } | null;
  traces: { error_findings: array; latency_findings: array; bottleneck: string | null; count: number } | null;
  changes: { changes_found: boolean; findings: array; count: number } | null;
  monitors: { monitor_summary: object; alerting_monitors: array; slo_findings: array } | null;
  dependencies: { all_dependencies_healthy: boolean; findings: array; unhealthy_upstream_count: number } | null;
}
```

### 4. VALIDATION (DOD)

```
CHECK 1: healthy_sources.length + degraded_sources.length + failed_sources.length == 6
  FAIL MESSAGE: "must account for all 6 sources"

CHECK 2: confidence_cap matches the formula:
  0 failed/degraded -> 1.0, 1 -> 0.85, 2 -> 0.70, 3+ -> 0.55
  FAIL MESSAGE: "confidence_cap does not match degradation formula"

CHECK 3: degradation_factor == (len(degraded_sources) + len(failed_sources)) / 6
  FAIL MESSAGE: "degradation_factor calculation mismatch"

CHECK 4: for each non-null section, the count matches the actual array length
  FAIL MESSAGE: "section count mismatch"

CHECK 5: total_evidence_ids == actual count of evidence entries with step starting with "1."
  FAIL MESSAGE: "total_evidence_ids count mismatch"
```

### 5. WRITES

```
state.step_1_3 = output
state.steps_completed.push("1.3")
state.step_durations["1.3"] = elapsed_ms
```

---

## STEP 1.4 — IS / IS NOT Analysis

```
STEP_ID:  "1.4"
TYPE:     LLM+TOOLS (hybrid — primarily analysis, supplementary tool calls)
MODEL:    opus
TIMEOUT:  90_000 ms (complex analysis — 7 dimensions)
MAX_TOKENS: 8192
DEPENDS:  1.3
```

### 1. READS

```
state.step_1_3   — compiled signal summary (entire object)
```

### 2. TOOL CALLS (supplementary — for BUSINESS IMPACT dimension)

These are called BEFORE the LLM prompt, to provide additional data
for the BUSINESS IMPACT dimension that may not be in the signal summary.

Only call if service_name is non-null.

```
CALL 1: slo_status
  PARAMS:
    service: state.step_1_3.service_name
    timeframe: "7d"
    environment: state.step_1_3.environment
  EXPECT: CSV with SLO details including burn rate
  NOTE: This may overlap with 1.2e data. That's OK — we want the freshest 7d view.

CALL 2: error_analysis
  PARAMS:
    service: state.step_1_3.service_name
    timeframe: "1h"
    environment: state.step_1_3.environment
    severity: "all"
    detail: "detailed"
  EXPECT: CSV with error groups including count and trend
```

### 3. PROMPT

**System prompt:**
```
You are performing the IS / IS NOT analysis step of an incident diagnosis chain.
This is the most important analytical step in Phase 1.

Your job: analyze the compiled signal summary across 7 dimensions. For each
dimension, determine what IS happening vs what IS NOT happening, backed by
evidence from the signal summary.

The IS NOT column is as important as IS. It defines scope, eliminates noise,
and prevents tunnel vision. "NOT staging" is critical information.
"NOT /search endpoint" narrows the investigation.

Output valid JSON matching the schema exactly. Every claim must cite
evidence_ids from the signal summary. If you cannot determine a dimension,
mark it "unknown" with a reason.

Do NOT hypothesize about causes. This is pure perception — WHAT is happening,
not WHY.
```

**User prompt:**
```
COMPILED SIGNAL SUMMARY:
{JSON.stringify(state.step_1_3, null, 2)}

SUPPLEMENTARY TOOL RESULTS (for BUSINESS IMPACT dimension):

[slo_status (7d)] →
{slo_status_result OR "TOOL FAILED: {error}"}

[error_analysis (1h)] →
{error_analysis_result OR "TOOL FAILED: {error}"}

Analyze the signal summary across these 7 dimensions.
For each dimension, provide IS statements and IS NOT statements.
Every statement must cite evidence_ids from the ledger.

DIMENSIONS:

1. WHAT — What IS the problem? Which symptoms, endpoints, features, error types
   are affected? What IS NOT affected? Which similar things are working fine?

2. WHERE — Where IS the problem? Which regions, environments, hosts, pods, services?
   Where IS NOT? Which regions/environments are healthy?

3. WHEN — When did it start? Is it continuous or intermittent?
   Onset time. Pattern: continuous, intermittent, periodic, escalating, unknown.
   When does it NOT happen?

4. SCOPE (HOW MUCH) — What percentage of traffic/requests is affected?
   Quantitative blast radius. Comparison to baseline.
   What percentage IS NOT affected (the healthy part)?

5. PATTERN — What behavioral pattern? Growing? Shrinking? Stable? Oscillating?
   Correlated with traffic? What pattern is it NOT following?

6. CHANGE CORRELATION — Does the problem correlate with a recent change?
   Deploy? Config change? If yes: change timestamp vs onset timestamp.
   If no: state explicitly "no change correlation found" (important negative).

7. BUSINESS IMPACT — Users affected estimate. Requests failed estimate.
   Revenue risk estimate. SLA/SLO breach risk (from supplementary tool data).
   What business functions are NOT affected?

For each dimension, if evidence is insufficient, mark status as "partial" or
"unknown" and explain what data is missing.

Output JSON:
{
  "dimensions": {
    "what": {
      "is": [{ "statement": string, "evidence_ids": string[] }],
      "is_not": [{ "statement": string, "evidence_ids": string[] }],
      "status": "complete" | "partial" | "unknown",
      "missing_data": string | null
    },
    "where": { same structure },
    "when": {
      "is": [{ "statement": string, "evidence_ids": string[] }],
      "is_not": [{ "statement": string, "evidence_ids": string[] }],
      "onset_time": string | null,
      "pattern": "continuous" | "intermittent" | "periodic" | "escalating" | "unknown",
      "status": "complete" | "partial" | "unknown",
      "missing_data": string | null
    },
    "scope": {
      "is": [{ "statement": string, "evidence_ids": string[] }],
      "is_not": [{ "statement": string, "evidence_ids": string[] }],
      "affected_pct": number | null,
      "status": "complete" | "partial" | "unknown",
      "missing_data": string | null
    },
    "pattern": { same structure as "what" },
    "change_correlation": {
      "is": [{ "statement": string, "evidence_ids": string[] }],
      "is_not": [{ "statement": string, "evidence_ids": string[] }],
      "correlated_change": string | null,
      "change_timestamp": string | null,
      "onset_timestamp": string | null,
      "time_delta_minutes": number | null,
      "status": "complete" | "partial" | "unknown",
      "missing_data": string | null
    },
    "business_impact": {
      "is": [{ "statement": string, "evidence_ids": string[] }],
      "is_not": [{ "statement": string, "evidence_ids": string[] }],
      "users_affected_estimate": string | null,
      "requests_failed_estimate": string | null,
      "revenue_risk": string | null,
      "slo_breach_risk": string | null,
      "status": "complete" | "partial" | "unknown",
      "missing_data": string | null
    }
  },
  "cross_dimensional_coherence": string,
  "evidence_created": [
    {
      "evidence_id": "E-1.4-001",
      "fact": string,
      "source_tool": string
    }
  ]
}

RULES:
- Every IS statement must cite at least 1 evidence_id
- IS NOT statements should add INFORMATION (not just negate IS)
  BAD: "is NOT /api/checkout" (just negation)
  GOOD: "NOT affecting /api/search, /api/catalog, /api/profile — these show normal error rates"
- cross_dimensional_coherence: 1-2 sentences checking that dimensions are consistent
  (e.g., WHEN onset aligns with CHANGE CORRELATION timestamps)
- evidence_created: any NEW evidence entries created from the supplementary tool calls
  (slo_status, error_analysis). Use "E-1.4-NNN" format.
```

### 4. OUTPUT SCHEMA

```typescript
interface Step1_4Output {
  dimensions: {
    what: DimensionOutput;
    where: DimensionOutput;
    when: DimensionOutput & {
      onset_time: string | null;
      pattern: "continuous" | "intermittent" | "periodic" | "escalating" | "unknown";
    };
    scope: DimensionOutput & {
      affected_pct: number | null;
    };
    pattern: DimensionOutput;
    change_correlation: DimensionOutput & {
      correlated_change: string | null;
      change_timestamp: string | null;
      onset_timestamp: string | null;
      time_delta_minutes: number | null;
    };
    business_impact: DimensionOutput & {
      users_affected_estimate: string | null;
      requests_failed_estimate: string | null;
      revenue_risk: string | null;
      slo_breach_risk: string | null;
    };
  };
  cross_dimensional_coherence: string;
  evidence_created: Array<{
    evidence_id: string;
    fact: string;
    source_tool: string;
  }>;
}

interface DimensionOutput {
  is: Array<{ statement: string; evidence_ids: string[] }>;
  is_not: Array<{ statement: string; evidence_ids: string[] }>;
  status: "complete" | "partial" | "unknown";
  missing_data: string | null;
}
```

### 5. EVIDENCE

```
For each item in output.evidence_created:
  Create EvidenceEntry:
    evidence_id: item.evidence_id
    fact: item.fact
    source_tool: item.source_tool
    source_step: "1.4"
    event_timestamp: null
    collected_at: now()
    confidence: 1.0
  Append to state.evidence_ledger
```

### 6. VALIDATION (DOD)

```
CHECK 1: all 7 dimensions present in output.dimensions
  FAIL MESSAGE: "all 7 dimensions required"

CHECK 2: every dimension has at least 1 IS statement
  FAIL MESSAGE: "every dimension must have at least 1 IS statement"

CHECK 3: every dimension has at least 1 IS NOT statement
  FAIL MESSAGE: "every dimension must have at least 1 IS NOT statement"

CHECK 4: every IS statement has at least 1 evidence_id
  FAIL MESSAGE: "every IS statement must cite at least 1 evidence_id"

CHECK 5: all cited evidence_ids exist in state.evidence_ledger
  FAIL MESSAGE: "evidence_id {id} not found in ledger"

CHECK 6: dimensions.what has specific endpoints/features/error types (not vague)
  Heuristic: at least 1 IS statement mentions a specific resource name
  FAIL MESSAGE: "WHAT dimension must cite specific affected resources"

CHECK 7: dimensions.where mentions specific locations (regions, environments, services)
  FAIL MESSAGE: "WHERE dimension must cite specific locations"

CHECK 8: dimensions.when.pattern is one of the allowed values
  FAIL MESSAGE: "pattern must be continuous/intermittent/periodic/escalating/unknown"

CHECK 9: dimensions.scope.affected_pct is between 0 and 100 (if non-null)
  FAIL MESSAGE: "affected_pct must be 0-100"

CHECK 10: dimensions.change_correlation — if correlated_change is non-null,
  change_timestamp and onset_timestamp must also be non-null
  FAIL MESSAGE: "correlated change must include timestamps"

CHECK 11: cross_dimensional_coherence is non-empty string
  FAIL MESSAGE: "cross_dimensional_coherence required"

CHECK 12: every IS NOT statement length > 20 chars
  (guards against lazy negations like "NOT affected")
  FAIL MESSAGE: "IS NOT statements must be informative (> 20 chars)"
```

### 7. ON FAILURE

```
IF LLM fails after retry:
  Mark step as FAILED
  Write null to state.step_1_4
  This is a CRITICAL failure — the chain can continue but quality will be very low
  Set state.flags.LOW_CONFIDENCE = true
```

### 8. WRITES

```
state.step_1_4 = output
state.steps_completed.push("1.4")
state.step_durations["1.4"] = elapsed_ms
```

---

## STEP 1.5b — Classify Domain (Cynefin)

```
STEP_ID:  "1.5b"
TYPE:     LLM
MODEL:    sonnet
TIMEOUT:  30_000 ms
MAX_TOKENS: 2048
DEPENDS:  1.4
PARALLEL: GROUP 2 (runs simultaneously with 1.5c, 1.5d)
```

### 1. READS

```
state.step_1_4   — IS/IS NOT matrix
```

### 2. PROMPT

**System prompt:**
```
You are a Cynefin domain classifier for incident diagnosis. You classify
the incident into one of four domains based on the IS/IS NOT evidence.
This classification determines how deep the diagnosis chain goes.

Be conservative: when in doubt between SIMPLE and COMPLICATED, choose
COMPLICATED. When in doubt between COMPLICATED and COMPLEX, choose COMPLEX.
It is better to over-investigate than to miss something.

Output valid JSON. No commentary.
```

**User prompt:**
```
IS / IS NOT MATRIX:
{JSON.stringify(state.step_1_4.dimensions, null, 2)}

Classify this incident into a Cynefin domain using these criteria:

SIMPLE:
  - Single strong correlation with high confidence
  - Single service affected
  - No contradictions in IS/IS NOT
  - Any engineer would immediately say "it's this"
  → diagnostic_depth: "minimal"

COMPLICATED:
  - Correlations exist but multiple possible explanations
  - OR multiple services affected
  - OR cause-effect plausible but not conclusive
  → diagnostic_depth: "standard"

COMPLEX:
  - No clear correlations
  - OR IS/IS NOT has status "unknown" in >= 3 dimensions
  - OR pattern is novel (no archetype would match)
  - Cause-effect only visible in retrospect
  → diagnostic_depth: "deep"

CHAOTIC:
  - Multiple unrelated failures simultaneously
  - OR IS/IS NOT shows contradictions across dimensions
  - OR system in cascading failure state
  → diagnostic_depth: "exploratory"

Count the unknown dimensions: {count dimensions where status == "unknown"}.

Output JSON:
{
  "domain": "SIMPLE" | "COMPLICATED" | "COMPLEX" | "CHAOTIC",
  "diagnostic_depth": "minimal" | "standard" | "deep" | "exploratory",
  "rationale": string,
  "supporting_evidence_ids": string[],
  "unknown_dimension_count": number,
  "key_signals": [string]
}

rationale: 2-3 sentences explaining why this domain was chosen, citing specific
IS/IS NOT evidence. Must reference the criteria above.

key_signals: the 2-3 most important signals that drove the classification.
```

### 3. OUTPUT SCHEMA

```typescript
interface Step1_5bOutput {
  domain: "SIMPLE" | "COMPLICATED" | "COMPLEX" | "CHAOTIC";
  diagnostic_depth: "minimal" | "standard" | "deep" | "exploratory";
  rationale: string;
  supporting_evidence_ids: string[];
  unknown_dimension_count: number;
  key_signals: string[];
}
```

### 4. VALIDATION (DOD)

```
CHECK 1: domain is one of SIMPLE, COMPLICATED, COMPLEX, CHAOTIC
  FAIL MESSAGE: "domain must be SIMPLE/COMPLICATED/COMPLEX/CHAOTIC"

CHECK 2: diagnostic_depth matches domain:
  SIMPLE -> minimal, COMPLICATED -> standard, COMPLEX -> deep, CHAOTIC -> exploratory
  FAIL MESSAGE: "diagnostic_depth does not match domain"

CHECK 3: rationale is non-empty and length >= 50 chars
  FAIL MESSAGE: "rationale must be substantive (>= 50 chars)"

CHECK 4: supporting_evidence_ids has at least 1 entry
  FAIL MESSAGE: "must cite at least 1 evidence_id"

CHECK 5: all cited evidence_ids exist in state.evidence_ledger
  FAIL MESSAGE: "evidence_id {id} not found in ledger"

CHECK 6: if unknown_dimension_count >= 3, domain must be COMPLEX or CHAOTIC
  FAIL MESSAGE: "3+ unknown dimensions requires COMPLEX or CHAOTIC domain"

CHECK 7: key_signals has 2-3 entries
  FAIL MESSAGE: "must have 2-3 key signals"
```

### 5. WRITES

```
state.step_1_5b = output
state.steps_completed.push("1.5b")
state.step_durations["1.5b"] = elapsed_ms
```

---

## STEP 1.5c — Pattern Match (RPD Archetypes)

```
STEP_ID:  "1.5c"
TYPE:     LLM
MODEL:    sonnet
TIMEOUT:  30_000 ms
MAX_TOKENS: 4096
DEPENDS:  1.4
PARALLEL: GROUP 2
```

### 1. READS

```
state.step_1_4   — IS/IS NOT matrix
```

### 2. PROMPT

**System prompt:**
```
You are a pattern matcher for incident diagnosis. You match the IS/IS NOT
evidence against known incident archetypes using Recognition-Primed Decision
(RPD) methodology.

For each match, provide:
- Supporting evidence (what in IS/IS NOT matches this archetype)
- Contradicting evidence (what in IS NOT contradicts this archetype)
- Prior probability (how likely this is the correct pattern)

If no archetype matches well, use UNKNOWN with novel=true.
Anti-tunnel-vision rule: if top prior < 0.8, you MUST provide >= 2 archetypes.
If top prior >= 0.8, a single archetype is acceptable.

Output valid JSON. No commentary.
```

**User prompt:**
```
IS / IS NOT MATRIX:
{JSON.stringify(state.step_1_4.dimensions, null, 2)}

ARCHETYPE LIBRARY (match against these):

DEPLOY_REGRESSION      - recent deploy correlates with onset
CONFIG_DRIFT           - config change caused unexpected behavior
DEPENDENCY_FAILURE     - upstream/downstream service degraded
CAPACITY_EXHAUSTION    - resource limits hit (CPU, memory, connections, disk)
DATA_CORRUPTION        - bad data flowing through system
NETWORK_PARTITION      - connectivity issues between components
THUNDERING_HERD        - sudden traffic spike or retry storm
CASCADING_FAILURE      - failure propagating across services
MEMORY_LEAK            - gradual resource exhaustion over time
QUEUE_BACKUP           - message queue growing unboundedly
THIRD_PARTY_OUTAGE     - external provider degradation
SECURITY_INCIDENT      - unauthorized access or attack
CERT_EXPIRY            - TLS/certificate/credential expiration
DNS_ISSUE              - name resolution failure or propagation delay
CLOCK_SKEW             - time synchronization issues
UNKNOWN                - incident doesn't match any known pattern

Match the IS/IS NOT evidence against archetypes. For each match:
- List supporting IS evidence_ids
- List contradicting IS NOT evidence_ids
- Assign prior probability (must sum to <= 1.0)

Output JSON:
{
  "matches": [
    {
      "archetype": string,
      "prior": number,
      "supporting_evidence_ids": string[],
      "contradicting_evidence_ids": string[],
      "supporting_reasoning": string,
      "contradicting_reasoning": string,
      "novel": boolean
    }
  ],
  "top_prior": number,
  "hypothesis_count": number
}

Sort by prior descending.
top_prior = matches[0].prior.
hypothesis_count = len(matches).
If top_prior < 0.8: hypothesis_count must be >= 2.
novel = true only for UNKNOWN archetype.
All priors must sum to <= 1.0.
```

### 3. OUTPUT SCHEMA

```typescript
interface Step1_5cOutput {
  matches: Array<{
    archetype: string;
    prior: number;
    supporting_evidence_ids: string[];
    contradicting_evidence_ids: string[];
    supporting_reasoning: string;
    contradicting_reasoning: string;
    novel: boolean;
  }>;
  top_prior: number;
  hypothesis_count: number;
}
```

### 4. VALIDATION (DOD)

```
CHECK 1: matches has at least 1 entry
  FAIL MESSAGE: "must have at least 1 match"

CHECK 2: if top_prior < 0.8, hypothesis_count >= 2
  FAIL MESSAGE: "anti-tunnel-vision: top prior < 0.8 requires >= 2 hypotheses"

CHECK 3: sum of all priors <= 1.0
  FAIL MESSAGE: "prior probabilities must sum to <= 1.0"

CHECK 4: matches sorted by prior descending
  FAIL MESSAGE: "matches must be sorted by prior descending"

CHECK 5: top_prior == matches[0].prior
  FAIL MESSAGE: "top_prior must match first match's prior"

CHECK 6: every match has at least 1 supporting_evidence_id
  FAIL MESSAGE: "every match must have supporting evidence"

CHECK 7: all cited evidence_ids exist in state.evidence_ledger
  FAIL MESSAGE: "evidence_id {id} not found in ledger"

CHECK 8: every match.archetype is from the archetype library list
  FAIL MESSAGE: "archetype {name} not in library"

CHECK 9: only UNKNOWN archetype can have novel == true
  FAIL MESSAGE: "only UNKNOWN archetype can be novel"
```

### 5. WRITES

```
state.step_1_5c = output
state.steps_completed.push("1.5c")
state.step_durations["1.5c"] = elapsed_ms
```

---

## STEP 1.5d — Classify Severity

```
STEP_ID:  "1.5d"
TYPE:     LLM
MODEL:    sonnet
TIMEOUT:  30_000 ms
MAX_TOKENS: 1024
DEPENDS:  1.4
PARALLEL: GROUP 2
```

### 1. READS

```
state.step_1_4.dimensions.scope    — SCOPE dimension
state.step_1_4.dimensions.what     — WHAT dimension
state.step_1_4.dimensions.business_impact  — BUSINESS IMPACT dimension
```

### 2. PROMPT

**System prompt:**
```
You are a severity classifier for incident diagnosis. Classify the incident
as P1, P2, P3, or P4 based on the IS/IS NOT evidence for SCOPE, WHAT,
and BUSINESS IMPACT dimensions.

Output valid JSON. No commentary.
```

**User prompt:**
```
WHAT dimension:
{JSON.stringify(state.step_1_4.dimensions.what, null, 2)}

SCOPE dimension:
{JSON.stringify(state.step_1_4.dimensions.scope, null, 2)}

BUSINESS IMPACT dimension:
{JSON.stringify(state.step_1_4.dimensions.business_impact, null, 2)}

Classify severity using these definitions:

P1 - Complete outage or data loss. Multiple services. User-facing.
P2 - Severe degradation. One service significantly impacted. User-visible.
P3 - Partial degradation. Functional but impaired. Minor user impact.
P4 - Minor issue. No user-visible impact. Monitoring/operational concern.

Output JSON:
{
  "severity": "P1" | "P2" | "P3" | "P4",
  "justification": string,
  "blast_radius": "single_endpoint" | "single_service" | "multiple_services" | "platform",
  "supporting_evidence_ids": string[]
}

justification: 1-2 sentences citing SCOPE and WHAT evidence.
```

### 3. OUTPUT SCHEMA

```typescript
interface Step1_5dOutput {
  severity: "P1" | "P2" | "P3" | "P4";
  justification: string;
  blast_radius: "single_endpoint" | "single_service" | "multiple_services" | "platform";
  supporting_evidence_ids: string[];
}
```

### 4. VALIDATION (DOD)

```
CHECK 1: severity is one of P1, P2, P3, P4
  FAIL MESSAGE: "severity must be P1/P2/P3/P4"

CHECK 2: blast_radius is one of single_endpoint, single_service, multiple_services, platform
  FAIL MESSAGE: "blast_radius invalid"

CHECK 3: justification is non-empty and length >= 30 chars
  FAIL MESSAGE: "justification must be substantive"

CHECK 4: supporting_evidence_ids has at least 1 entry
  FAIL MESSAGE: "must cite evidence"

CHECK 5: all cited evidence_ids exist in state.evidence_ledger
  FAIL MESSAGE: "evidence_id {id} not found in ledger"

CHECK 6: severity-blast_radius coherence:
  P1 requires blast_radius multiple_services or platform
  P4 requires blast_radius single_endpoint or single_service
  FAIL MESSAGE: "severity-blast_radius mismatch"
```

### 5. WRITES

```
state.step_1_5d = output
state.steps_completed.push("1.5d")
state.step_durations["1.5d"] = elapsed_ms
```

---

## STEP 1.5e — Decision Gate

```
STEP_ID:  "1.5e"
TYPE:     CODE (no LLM — deterministic routing)
TIMEOUT:  5_000 ms
DEPENDS:  1.5b, 1.5c, 1.5d (JOIN — wait for ALL)
```

### 1. READS

```
state.step_1_5b  — domain classification
state.step_1_5c  — pattern matches
state.step_1_5d  — severity classification
state.step_1_4   — IS/IS NOT matrix (for working diagnosis construction on fast path)
```

### 2. ALGORITHM (pseudocode — implement exactly)

```python
def execute_step_1_5e(state):
    domain = state.step_1_5b.domain
    top_match = state.step_1_5c.matches[0] if state.step_1_5c.matches else None
    top_prior = state.step_1_5c.top_prior if top_match else 0.0
    severity = state.step_1_5d.severity

    # DECISION LOGIC
    working_diagnosis = None

    if domain == "SIMPLE" and top_prior >= 0.8:
        # FAST PATH
        route = "FAST_PATH"

        # Construct working diagnosis from archetype + IS/IS NOT evidence
        # This is a template fill, not LLM reasoning
        archetype = top_match.archetype

        # Build diagnosis statement from IS evidence
        what_is = state.step_1_4.dimensions.what.is[0].statement if state.step_1_4.dimensions.what.is else "unknown"
        where_is = state.step_1_4.dimensions.where.is[0].statement if state.step_1_4.dimensions.where.is else "unknown"
        when_is = state.step_1_4.dimensions.when.is[0].statement if state.step_1_4.dimensions.when.is else "unknown"
        change = state.step_1_4.dimensions.change_correlation.correlated_change

        working_diagnosis = f"{archetype}: {what_is}"
        if change:
            working_diagnosis += f" — correlated with {change}"
        working_diagnosis += f" ({where_is}, {when_is})"

    elif domain == "CHAOTIC":
        route = "CHAOTIC_PATH"
        state.flags.CHAOTIC_UNCERTAINTY = True
        state.flags.HUMAN_ESCALATION_RECOMMENDED = True

    else:
        route = "STANDARD_PATH"

    # TIME ESTIMATION
    time_estimates = {
        "FAST_PATH": { "remaining_ms": 180_000, "label": "~2-3 min remaining" },
        "STANDARD_PATH": { "remaining_ms": 420_000, "label": "~6-8 min remaining" },
        "CHAOTIC_PATH": { "remaining_ms": 540_000, "label": "~8-10 min remaining" },
    }

    # Override for COMPLEX (deep path goes through STANDARD_PATH route but takes longer)
    if domain == "COMPLEX" and route == "STANDARD_PATH":
        time_estimates["STANDARD_PATH"] = { "remaining_ms": 660_000, "label": "~10-12 min remaining" }

    time_estimate = time_estimates[route]

    return {
        "route": route,
        "domain": domain,
        "severity": severity,
        "top_archetype": top_match.archetype if top_match else None,
        "top_prior": top_prior,
        "working_diagnosis": working_diagnosis,
        "time_estimate": time_estimate,
        "flags_set": {
            "CHAOTIC_UNCERTAINTY": state.flags.CHAOTIC_UNCERTAINTY,
            "HUMAN_ESCALATION_RECOMMENDED": state.flags.HUMAN_ESCALATION_RECOMMENDED,
        }
    }
```

### 3. OUTPUT SCHEMA

```typescript
interface Step1_5eOutput {
  route: "FAST_PATH" | "STANDARD_PATH" | "CHAOTIC_PATH";
  domain: string;
  severity: string;
  top_archetype: string | null;
  top_prior: number;
  working_diagnosis: string | null;  // non-null only on FAST_PATH
  time_estimate: {
    remaining_ms: number;
    label: string;
  };
  flags_set: {
    CHAOTIC_UNCERTAINTY: boolean;
    HUMAN_ESCALATION_RECOMMENDED: boolean;
  };
}
```

### 4. VALIDATION (DOD)

```
CHECK 1: route is one of FAST_PATH, STANDARD_PATH, CHAOTIC_PATH
  FAIL MESSAGE: "route must be FAST_PATH/STANDARD_PATH/CHAOTIC_PATH"

CHECK 2: if route == FAST_PATH, working_diagnosis must be non-null and length >= 20
  FAIL MESSAGE: "FAST_PATH requires working_diagnosis"

CHECK 3: if route == FAST_PATH, domain must be SIMPLE and top_prior >= 0.8
  FAIL MESSAGE: "FAST_PATH requires SIMPLE domain + prior >= 0.8"

CHECK 4: if domain == CHAOTIC, flags_set.CHAOTIC_UNCERTAINTY must be true
  FAIL MESSAGE: "CHAOTIC domain must set CHAOTIC_UNCERTAINTY flag"

CHECK 5: if domain == CHAOTIC, flags_set.HUMAN_ESCALATION_RECOMMENDED must be true
  FAIL MESSAGE: "CHAOTIC domain must set HUMAN_ESCALATION_RECOMMENDED flag"

CHECK 6: time_estimate.remaining_ms > 0
  FAIL MESSAGE: "time estimate must be positive"
```

### 5. WRITES

```
state.step_1_5e = output
state.route = output.route
state.steps_completed.push("1.5e")
state.step_durations["1.5e"] = elapsed_ms

// Emit progress event with time estimate
emit_progress_event({
  step_id: "1.5e",
  step_name: "Decision Gate",
  phase: 1,
  status: "success",
  duration_ms: elapsed_ms,
  steps_completed: state.steps_completed.length,
  steps_total: 41,
  phase_progress: { completed: 13, total: 13 },
  estimated_remaining_ms: output.time_estimate.remaining_ms
})
```

---

## PHASE 1 COMPLETE

```
At this point, the runner:

1. Has completed all 13 Phase 1 steps
2. Has set state.route to FAST_PATH, STANDARD_PATH, or CHAOTIC_PATH
3. Has the IS/IS NOT matrix (step 1.4)
4. Has domain classification (step 1.5b)
5. Has pattern matches with priors (step 1.5c)
6. Has severity classification (step 1.5d)
7. Has time estimate for remaining phases

NEXT:
  IF state.route == "FAST_PATH":
    Skip Phase 2 entirely.
    Mark steps 2.1, 2.2a, 2.2b, 2.2c, 2.2d, 2.3, 2.4 as SKIPPED.
    Set state.step_2_3 to a synthetic output:
      {
        working_diagnosis: state.step_1_5e.working_diagnosis,
        confidence: state.step_1_5c.top_prior,
        confidence_level: "HIGH",
        eliminated: [],
        survivors: [{ hypothesis: state.step_1_5e.working_diagnosis,
                      archetype: state.step_1_5e.top_archetype,
                      posterior: state.step_1_5c.top_prior }],
        red_herrings: [],
        route: "FAST_PATH"
      }
    Set state.step_2_4 to null (no fault tree on fast path)
    Proceed to PARALLEL GROUP 4 (Phase 3: steps 3.1a-f)

  IF state.route == "STANDARD_PATH" or "CHAOTIC_PATH":
    Proceed to step 2.1 (Phase 2)
```

---

# PHASE 2 — COMPREHEND

> 7 micro-steps. Cognitive goal: understand what signals mean.
> After this phase, we have a working diagnosis backed by tested hypotheses.
> **SKIPPED ENTIRELY ON FAST PATH.**

---

## STEP 2.1 — Generate Differential Diagnosis

```
STEP_ID:  "2.1"
TYPE:     LLM
MODEL:    opus
TIMEOUT:  60_000 ms
MAX_TOKENS: 4096
DEPENDS:  1.5e (standard or chaotic path only)
```

### 1. READS

```
state.step_1_4    — IS/IS NOT matrix
state.step_1_5c   — pattern matches with priors
```

### 2. PROMPT

**System prompt:**
```
You are generating a differential diagnosis for an incident. You take pattern
matches (archetypes with priors) and refine them into specific, testable
hypotheses.

Each hypothesis must be specific enough to be WRONG. "Something broke" is not
a hypothesis. "Redis connection pool exhausted due to connection leak in
checkout-service after deploy abc123" is a hypothesis.

Each hypothesis must have testable predictions: what specific tool call would
confirm or refute it, and what the expected result would be.

Output valid JSON. No commentary.
```

**User prompt:**
```
IS / IS NOT MATRIX:
{JSON.stringify(state.step_1_4.dimensions, null, 2)}

PATTERN MATCHES:
{JSON.stringify(state.step_1_5c.matches, null, 2)}

Generate 3-5 hypotheses. Each must be:
1. Specific enough to be wrong
2. Have >= 2 testable predictions (tool + expected result if TRUE)
3. Have >= 1 falsifiable prediction (tool + expected result if FALSE)
4. Linked to an archetype from the pattern matches

Anti-tunnel-vision: if top match prior < 0.8, hypotheses MUST span >= 2 archetypes.
If top match prior >= 0.8, single archetype is acceptable but still generate
alternative-archetype hypotheses if prior allows.

Output JSON:
{
  "hypotheses": [
    {
      "id": "H1",
      "archetype": string,
      "statement": string,
      "prior_probability": number,
      "testable_predictions": [
        {
          "tool": string,
          "params": object,
          "expected_if_true": string,
          "expected_if_false": string,
          "prediction_type": "confirmatory" | "falsifiable"
        }
      ],
      "evidence_ids_supporting": string[],
      "evidence_ids_contradicting": string[]
    }
  ],
  "archetypes_covered": string[],
  "total_probability": number
}

total_probability = sum of all prior_probability. Must be <= 1.0.
archetypes_covered = unique archetypes across hypotheses.
```

### 3. OUTPUT SCHEMA

```typescript
interface Step2_1Output {
  hypotheses: Array<{
    id: string;                    // "H1", "H2", etc.
    archetype: string;
    statement: string;
    prior_probability: number;
    testable_predictions: Array<{
      tool: string;
      params: Record<string, any>;
      expected_if_true: string;
      expected_if_false: string;
      prediction_type: "confirmatory" | "falsifiable";
    }>;
    evidence_ids_supporting: string[];
    evidence_ids_contradicting: string[];
  }>;
  archetypes_covered: string[];
  total_probability: number;
}
```

### 4. VALIDATION (DOD)

```
CHECK 1: hypotheses.length >= 3 and <= 5
  FAIL MESSAGE: "must have 3-5 hypotheses"

CHECK 2: every hypothesis has a statement length >= 30 chars
  FAIL MESSAGE: "hypothesis statement must be specific (>= 30 chars)"

CHECK 3: every hypothesis has >= 2 testable_predictions
  FAIL MESSAGE: "every hypothesis needs >= 2 testable predictions"

CHECK 4: every hypothesis has >= 1 prediction with prediction_type == "falsifiable"
  FAIL MESSAGE: "every hypothesis needs >= 1 falsifiable prediction"

CHECK 5: total_probability <= 1.0
  FAIL MESSAGE: "total probability must be <= 1.0"

CHECK 6: if state.step_1_5c.top_prior < 0.8, archetypes_covered.length >= 2
  FAIL MESSAGE: "anti-tunnel-vision: must span >= 2 archetypes when top prior < 0.8"

CHECK 7: every hypothesis.id is unique
  FAIL MESSAGE: "hypothesis IDs must be unique"

CHECK 8: every prediction has non-empty tool and params
  FAIL MESSAGE: "every prediction must specify tool and params"
```

### 5. WRITES

```
state.step_2_1 = output
state.steps_completed.push("2.1")
state.step_durations["2.1"] = elapsed_ms
```

---

## STEPS 2.2a-d — Test Hypotheses (PARALLEL GROUP 3)

```
STEP_ID:  "2.2a" | "2.2b" | "2.2c" | "2.2d"
TYPE:     LLM+TOOLS
MODEL:    sonnet
TIMEOUT:  60_000 ms per step
MAX_TOKENS: 4096
DEPENDS:  2.1
PARALLEL: GROUP 3 (all run simultaneously)
```

Each step tests one hypothesis. The runner creates 2.2a for H1, 2.2b for H2,
2.2c for H3, 2.2d for H4 (and H5 if exists — 2.2d tests both H4 and H5).

If step 2.1 produced only 3 hypotheses, step 2.2d tests H3 alternatives
(re-examine H3 from different angle). Never skip 2.2d.

### 1. READS (for step 2.2X testing hypothesis HN)

```
state.step_2_1.hypotheses[N-1]    — the hypothesis to test
```

### 2. TOOL CALLS

Execute the tool calls specified in the hypothesis's testable_predictions.

```
For each prediction in hypothesis.testable_predictions:
  CALL: prediction.tool
    PARAMS: prediction.params
    EXPECT: tool response to compare against expected_if_true / expected_if_false
```

### 3. PROMPT

**System prompt:**
```
You are testing a specific hypothesis in an incident diagnosis chain.
You have the hypothesis and the results of tool calls made to test it.

Your job: compare each tool result against the expected outcomes.
For each prediction, determine if the result SUPPORTS, CONTRADICTS, or is
NEUTRAL toward the hypothesis.

Update the hypothesis probability based on the evidence.

Output valid JSON. No commentary.
```

**User prompt:**
```
HYPOTHESIS UNDER TEST:
  ID: {hypothesis.id}
  Statement: {hypothesis.statement}
  Archetype: {hypothesis.archetype}
  Prior probability: {hypothesis.prior_probability}

PREDICTIONS AND RESULTS:
{for each prediction:}
  Prediction {i}:
    Tool: {prediction.tool}
    Params: {JSON.stringify(prediction.params)}
    Expected if TRUE: {prediction.expected_if_true}
    Expected if FALSE: {prediction.expected_if_false}
    ACTUAL RESULT: {tool_result OR "TOOL FAILED: {error}"}
{end for}

For each prediction, assess:
- Does the actual result match expected_if_true? → SUPPORTS
- Does the actual result match expected_if_false? → CONTRADICTS
- Neither / unclear? → NEUTRAL

Update hypothesis probability:
- Each SUPPORTS: multiply prior by 1.3 (up to 0.95 cap)
- Each CONTRADICTS: multiply prior by 0.5
- Each NEUTRAL: no change
- Cap final posterior at 0.95

Flag any UNEXPECTED findings — results that don't match either expected outcome.
These may indicate a new hypothesis is needed.

Output JSON:
{
  "hypothesis_id": string,
  "prediction_results": [
    {
      "prediction_index": number,
      "tool": string,
      "verdict": "supports" | "contradicts" | "neutral",
      "reasoning": string,
      "evidence_id": string,
      "unexpected_finding": string | null
    }
  ],
  "supports_count": number,
  "contradicts_count": number,
  "neutral_count": number,
  "posterior_probability": number,
  "overall_verdict": "supports" | "contradicts" | "neutral",
  "unexpected_findings": string[]
}
```

### 4. OUTPUT SCHEMA

```typescript
interface Step2_2Output {
  hypothesis_id: string;
  prediction_results: Array<{
    prediction_index: number;
    tool: string;
    verdict: "supports" | "contradicts" | "neutral";
    reasoning: string;
    evidence_id: string;
    unexpected_finding: string | null;
  }>;
  supports_count: number;
  contradicts_count: number;
  neutral_count: number;
  posterior_probability: number;
  overall_verdict: "supports" | "contradicts" | "neutral";
  unexpected_findings: string[];
}
```

### 5. EVIDENCE

```
For each result in output.prediction_results:
  Create EvidenceEntry:
    evidence_id: result.evidence_id
    fact: "{result.tool}: {result.reasoning}"
    source_tool: result.tool
    source_step: step_id (e.g., "2.2a")
    event_timestamp: null
    collected_at: now()
    confidence: 1.0
  Append to state.evidence_ledger
```

### 6. VALIDATION (DOD)

```
CHECK 1: prediction_results.length == number of predictions in hypothesis
  FAIL MESSAGE: "must test all predictions"

CHECK 2: every prediction_result has a non-empty reasoning
  FAIL MESSAGE: "every test must have reasoning"

CHECK 3: supports_count + contradicts_count + neutral_count == prediction_results.length
  FAIL MESSAGE: "verdict counts must match total"

CHECK 4: posterior_probability is between 0.0 and 0.95
  FAIL MESSAGE: "posterior must be 0.0-0.95"

CHECK 5: overall_verdict consistent with verdicts:
  if contradicts_count > supports_count → overall must be "contradicts"
  if supports_count > contradicts_count → overall must be "supports"
  if equal → overall must be "neutral"
  FAIL MESSAGE: "overall_verdict inconsistent with individual verdicts"

CHECK 6: every evidence_id matches pattern /^E-2\.2[a-d]-\d{3}$/
  FAIL MESSAGE: "evidence_id format wrong"
```

### 7. WRITES

```
state.step_2_2a = output (for hypothesis H1)
state.step_2_2b = output (for hypothesis H2)
state.step_2_2c = output (for hypothesis H3)
state.step_2_2d = output (for hypothesis H4/H5)
state.steps_completed.push(step_id)
state.step_durations[step_id] = elapsed_ms
```

---

## STEP 2.3 — Eliminate Hypotheses + Decision Gate

```
STEP_ID:  "2.3"
TYPE:     LLM
MODEL:    opus
TIMEOUT:  60_000 ms
MAX_TOKENS: 4096
DEPENDS:  2.2a, 2.2b, 2.2c, 2.2d (JOIN), 1.3 (degradation_factor)
```

### 1. READS

```
state.step_2_1         — original hypotheses
state.step_2_2a        — H1 test results
state.step_2_2b        — H2 test results
state.step_2_2c        — H3 test results
state.step_2_2d        — H4/H5 test results
state.step_1_3.confidence_cap  — degradation cap
```

### 2. PROMPT

**System prompt:**
```
You are eliminating hypotheses based on test results. For each hypothesis,
decide: ELIMINATED (contradicted by evidence), SURVIVING (supported or
neutral), or INSUFFICIENT (not enough data).

The working diagnosis is the top surviving hypothesis. State it as a single
specific sentence — not the archetype name.

Identify red herrings: signals that coincided with the incident but are
demonstrably not causal. Each red herring must have evidence explaining
why it is not the cause.

Output valid JSON. No commentary.
```

**User prompt:**
```
ORIGINAL HYPOTHESES:
{JSON.stringify(state.step_2_1.hypotheses, null, 2)}

TEST RESULTS:
H1: {JSON.stringify(state.step_2_2a, null, 2)}
H2: {JSON.stringify(state.step_2_2b, null, 2)}
H3: {JSON.stringify(state.step_2_2c, null, 2)}
H4/H5: {JSON.stringify(state.step_2_2d, null, 2)}

CONFIDENCE CAP (from degradation): {state.step_1_3.confidence_cap}

For each hypothesis:
1. Category: ELIMINATED / SURVIVING / INSUFFICIENT
2. If ELIMINATED: cite contradicting evidence_ids
3. If SURVIVING: cite supporting evidence_ids + posterior probability
4. Rank survivors by posterior probability

Working diagnosis = top survivor, as a specific 1-sentence statement.

Confidence calculation:
  raw_confidence = posterior of top survivor
  capped_confidence = min(raw_confidence, {state.step_1_3.confidence_cap})
  confidence_level:
    >= 0.8 → HIGH
    >= 0.5 → MEDIUM
    >= 0.3 → LOW
    < 0.3  → INSUFFICIENT

Output JSON:
{
  "eliminated": [
    {
      "hypothesis_id": string,
      "statement": string,
      "contradicting_evidence_ids": string[],
      "elimination_reasoning": string
    }
  ],
  "survivors": [
    {
      "hypothesis_id": string,
      "statement": string,
      "archetype": string,
      "posterior": number,
      "supporting_evidence_ids": string[]
    }
  ],
  "working_diagnosis": string,
  "raw_confidence": number,
  "capped_confidence": number,
  "confidence_level": "HIGH" | "MEDIUM" | "LOW" | "INSUFFICIENT",
  "red_herrings": [
    {
      "signal": string,
      "why_not_causal": string,
      "evidence_ids": string[]
    }
  ],
  "unexpected_findings": string[],
  "loop_recommended": boolean
}

loop_recommended = true IF:
  - capped_confidence < 0.5
  - AND there are unexpected_findings suggesting a new hypothesis
  (The runner will check loop_count before actually looping)
```

### 3. OUTPUT SCHEMA

```typescript
interface Step2_3Output {
  eliminated: Array<{
    hypothesis_id: string;
    statement: string;
    contradicting_evidence_ids: string[];
    elimination_reasoning: string;
  }>;
  survivors: Array<{
    hypothesis_id: string;
    statement: string;
    archetype: string;
    posterior: number;
    supporting_evidence_ids: string[];
  }>;
  working_diagnosis: string;
  raw_confidence: number;
  capped_confidence: number;
  confidence_level: "HIGH" | "MEDIUM" | "LOW" | "INSUFFICIENT";
  red_herrings: Array<{
    signal: string;
    why_not_causal: string;
    evidence_ids: string[];
  }>;
  unexpected_findings: string[];
  loop_recommended: boolean;
}
```

### 4. VALIDATION (DOD)

```
CHECK 1: eliminated.length + survivors.length == state.step_2_1.hypotheses.length
  FAIL MESSAGE: "must account for all hypotheses"

CHECK 2: every elimination has at least 1 contradicting_evidence_id
  FAIL MESSAGE: "every elimination must cite contradicting evidence"

CHECK 3: survivors sorted by posterior descending
  FAIL MESSAGE: "survivors must be sorted by posterior"

CHECK 4: working_diagnosis is non-empty and length >= 20
  FAIL MESSAGE: "working diagnosis must be specific"

CHECK 5: capped_confidence <= raw_confidence
  FAIL MESSAGE: "capped cannot exceed raw"

CHECK 6: capped_confidence <= state.step_1_3.confidence_cap
  FAIL MESSAGE: "confidence exceeds degradation cap"

CHECK 7: confidence_level matches capped_confidence:
  >= 0.8 → HIGH, >= 0.5 → MEDIUM, >= 0.3 → LOW, < 0.3 → INSUFFICIENT
  FAIL MESSAGE: "confidence_level does not match score"

CHECK 8: every red_herring has evidence_ids explaining why not causal
  FAIL MESSAGE: "red herrings must have evidence"

CHECK 9: all cited evidence_ids exist in state.evidence_ledger
  FAIL MESSAGE: "evidence_id {id} not found in ledger"
```

### 5. DECISION GATE (runner logic after step completes)

```python
def gate_2_3(state, loop_count):
    output = state.step_2_3

    if output.capped_confidence >= 0.8 and len(output.survivors) == 1:
        # High confidence, single survivor → proceed
        return "PROCEED_TO_2_4"

    if output.loop_recommended and loop_count < 1:
        # Low confidence + unexpected findings → loop back
        # Generate new hypothesis from unexpected findings
        # Re-run 2.2x with new hypothesis
        return "LOOP_BACK_TO_2_2"

    if len(output.survivors) == 0:
        # All eliminated → novel incident
        state.flags.HUMAN_ESCALATION_RECOMMENDED = True
        output.working_diagnosis = "undetermined — contributing factors analysis below"
        return "PROCEED_TO_2_4"

    # Default: proceed with best available
    return "PROCEED_TO_2_4"
```

### 6. WRITES

```
state.step_2_3 = output
state.steps_completed.push("2.3")
state.step_durations["2.3"] = elapsed_ms
```

---

## STEP 2.4 — Build Fault Tree

```
STEP_ID:  "2.4"
TYPE:     LLM
MODEL:    opus
TIMEOUT:  60_000 ms
MAX_TOKENS: 4096
DEPENDS:  2.3
```

### 1. READS

```
state.step_2_3  — working diagnosis + survivors
state.step_1_4  — IS/IS NOT matrix
```

### 2. PROMPT

**System prompt:**
```
You are building a NASA-style fault tree for an incident. The top event is
the incident. You decompose it into contributing causes using AND/OR logic.

AND gate: ALL children must be true for parent to occur.
OR gate: ANY child sufficient for parent.

Every leaf must have a status:
- CONFIRMED: evidence_id from the ledger proves this
- SUSPECTED: plausible but no evidence
- RULED_OUT: evidence_id proves this is NOT the case

The tree must have at least 2 levels of decomposition.
At least 1 leaf must be CONFIRMED (otherwise there's no evidence basis).

Output valid JSON. No commentary.
```

**User prompt:**
```
WORKING DIAGNOSIS:
{state.step_2_3.working_diagnosis}

SURVIVORS:
{JSON.stringify(state.step_2_3.survivors, null, 2)}

IS / IS NOT MATRIX:
{JSON.stringify(state.step_1_4.dimensions, null, 2)}

Build a fault tree. The top event = the incident (from working diagnosis).
Decompose into contributing causes.

Output JSON:
{
  "top_event": string,
  "tree": {
    "event": string,
    "gate": "AND" | "OR" | null,
    "children": [
      {
        "event": string,
        "gate": "AND" | "OR" | null,
        "children": [ ... ] | null,
        "leaf": {
          "status": "CONFIRMED" | "SUSPECTED" | "RULED_OUT",
          "evidence_id": string | null,
          "detail": string
        } | null
      }
    ]
  },
  "confirmed_count": number,
  "suspected_count": number,
  "ruled_out_count": number,
  "max_depth": number
}

Rules:
- Leaf nodes have leaf object, no children.
- Branch nodes have children, no leaf.
- AND gates have >= 2 children.
- OR gates have >= 2 children.
- confirmed_count >= 1 (at least one proven cause).
- max_depth >= 2.
```

### 3. OUTPUT SCHEMA

```typescript
interface FaultTreeNode {
  event: string;
  gate: "AND" | "OR" | null;     // null for leaf nodes
  children: FaultTreeNode[] | null;
  leaf: {
    status: "CONFIRMED" | "SUSPECTED" | "RULED_OUT";
    evidence_id: string | null;   // required for CONFIRMED and RULED_OUT
    detail: string;
  } | null;
}

interface Step2_4Output {
  top_event: string;
  tree: FaultTreeNode;
  confirmed_count: number;
  suspected_count: number;
  ruled_out_count: number;
  max_depth: number;
}
```

### 4. VALIDATION (DOD)

```
CHECK 1: max_depth >= 2
  FAIL MESSAGE: "fault tree must have >= 2 levels"

CHECK 2: confirmed_count >= 1
  FAIL MESSAGE: "must have >= 1 CONFIRMED leaf"

CHECK 3: every AND/OR gate has >= 2 children
  FAIL MESSAGE: "gates must have >= 2 children"

CHECK 4: every CONFIRMED leaf has an evidence_id
  FAIL MESSAGE: "CONFIRMED leaves must have evidence_id"

CHECK 5: every RULED_OUT leaf has an evidence_id
  FAIL MESSAGE: "RULED_OUT leaves must have evidence_id"

CHECK 6: all cited evidence_ids exist in state.evidence_ledger
  FAIL MESSAGE: "evidence_id {id} not found in ledger"

CHECK 7: no orphans (every node is reachable from root) and no cycles
  FAIL MESSAGE: "tree structure invalid"

CHECK 8: leaf nodes have leaf object and no children; branch nodes have children and no leaf
  FAIL MESSAGE: "node structure invalid: leaf/branch mismatch"
```

### 5. WRITES

```
state.step_2_4 = output
state.steps_completed.push("2.4")
state.step_durations["2.4"] = elapsed_ms
```

---

# PHASE 3 — DIAGNOSE

> 11 micro-steps. Cognitive goal: deep analysis.
> After this phase, we have contributing factors, barrier analysis,
> depth investigation, and adversarial challenge.

---

## STEPS 3.1a-f — Contributing Factors (PARALLEL GROUP 4)

```
STEP_ID:  "3.1a" | "3.1b" | "3.1c" | "3.1d" | "3.1e" | "3.1f"
TYPE:     LLM
MODEL:    sonnet
TIMEOUT:  45_000 ms per step
MAX_TOKENS: 3072
DEPENDS:  1.3, 2.3 (or 1.5e if FAST_PATH), 2.4 (or null if FAST_PATH)
PARALLEL: GROUP 4 (all 6 run simultaneously)
```

Each step analyzes ONE category of contributing factors:

```
3.1a — INFRASTRUCTURE: capacity, hardware, cloud, network, resources, scaling
3.1b — PROCESS: deploy process, review, testing gaps, change management, rollback
3.1c — CODE: bugs, regressions, logic errors, missing error handling, race conditions
3.1d — DATA: corrupt data, schema issues, migration failures, missing validation, cache
3.1e — MONITORING: missing alerts, wrong thresholds, alert fatigue, blind spots
3.1f — EXTERNAL: third-party outage, traffic spike, attack, cert expiry, DNS, weather
```

### 1. READS

```
state.step_1_3                — signal summary
state.step_2_3.working_diagnosis  — or state.step_1_5e.working_diagnosis on FAST PATH
state.step_2_4                — fault tree (null on FAST PATH)
```

### 2. PROMPT (template — substitute {CATEGORY} and {CATEGORY_DESCRIPTION})

**System prompt:**
```
You are analyzing contributing factors in the {CATEGORY} category for an
incident diagnosis. Your job is to determine if {CATEGORY_LOWER} factors
played a role in this incident.

For each factor you identify:
- Classify as DIRECT (caused the incident) or ENABLING (allowed it to happen)
- Classify as POINT (one-time, won't recur if fixed) or SYSTEMIC (ongoing risk)
- Cite evidence_ids from the signal summary

If you find NO factors in this category, state that explicitly with reasoning.
"No {CATEGORY_LOWER} factors found" is a valid and useful output.

Output valid JSON. No commentary.
```

**User prompt:**
```
CATEGORY: {CATEGORY}
DESCRIPTION: {CATEGORY_DESCRIPTION}

SIGNAL SUMMARY:
{JSON.stringify(state.step_1_3, null, 2)}

WORKING DIAGNOSIS:
{working_diagnosis}

FAULT TREE:
{JSON.stringify(state.step_2_4, null, 2) OR "Not available (FAST PATH)"}

Analyze the signal summary through the lens of {CATEGORY}.
{CATEGORY_SPECIFIC_PROMPTS — see below}

Output JSON:
{
  "category": "{CATEGORY}",
  "factors_found": boolean,
  "factors": [
    {
      "description": string,
      "role": "DIRECT" | "ENABLING",
      "nature": "POINT" | "SYSTEMIC",
      "evidence_ids": string[],
      "reasoning": string,
      "systemic_indicators": string[] | null
    }
  ],
  "no_factors_reasoning": string | null
}

If factors_found == false: factors must be empty, no_factors_reasoning must explain why.
If nature == SYSTEMIC: systemic_indicators must list specific indicators of ongoing risk.
```

**CATEGORY_SPECIFIC_PROMPTS:**

```
3.1a (INFRASTRUCTURE):
  Look for: resource exhaustion (CPU, memory, connections, disk),
  auto-scaling failures, cloud region issues, network connectivity,
  hardware degradation. Check metrics findings for capacity signals.

3.1b (PROCESS):
  Look for: missing code review, no canary deploy, no staging validation,
  missing rollback plan, inadequate change management, rushed deploy.
  Check changes findings for process gaps.

3.1c (CODE):
  Look for: recent code changes correlating with onset, error types
  suggesting bugs (null pointer, type errors, unhandled exceptions),
  regression patterns. Check trace errors and log errors.

3.1d (DATA):
  Look for: schema mismatches, data corruption signals, stale cache
  indicators, migration timing. Check log errors for data-related messages.

3.1e (MONITORING):
  Look for: delayed detection (logs show errors before monitor fired),
  missing monitors for affected metrics, threshold drift, alert fatigue.
  Check monitor summary and SLO findings.

3.1f (EXTERNAL):
  Look for: upstream dependency degradation, third-party API errors,
  unusual traffic patterns, security signals, certificate expiry.
  Check dependency findings and external calls.
```

### 3. OUTPUT SCHEMA

```typescript
interface Step3_1Output {
  category: string;
  factors_found: boolean;
  factors: Array<{
    description: string;
    role: "DIRECT" | "ENABLING";
    nature: "POINT" | "SYSTEMIC";
    evidence_ids: string[];
    reasoning: string;
    systemic_indicators: string[] | null;
  }>;
  no_factors_reasoning: string | null;
}
```

### 4. VALIDATION (DOD)

```
CHECK 1: if factors_found == true, factors.length >= 1
  FAIL MESSAGE: "factors_found is true but no factors listed"

CHECK 2: if factors_found == false, factors must be empty AND no_factors_reasoning non-empty
  FAIL MESSAGE: "no factors must have reasoning"

CHECK 3: every factor has non-empty description (>= 20 chars)
  FAIL MESSAGE: "factor descriptions must be specific"

CHECK 4: every factor has at least 1 evidence_id
  FAIL MESSAGE: "every factor must cite evidence"

CHECK 5: if nature == "SYSTEMIC", systemic_indicators must be non-null and length >= 1
  FAIL MESSAGE: "SYSTEMIC factors must list indicators"

CHECK 6: all evidence_ids exist in state.evidence_ledger
  FAIL MESSAGE: "evidence_id {id} not found"
```

### 5. WRITES

```
state.step_3_1a = output (for INFRASTRUCTURE)
state.step_3_1b = output (for PROCESS)
state.step_3_1c = output (for CODE)
state.step_3_1d = output (for DATA)
state.step_3_1e = output (for MONITORING)
state.step_3_1f = output (for EXTERNAL)
state.steps_completed.push(step_id)
state.step_durations[step_id] = elapsed_ms
```

---

## STEP 3.2a — Synthesize Contributing Factors

```
STEP_ID:  "3.2a"
TYPE:     LLM
MODEL:    opus
TIMEOUT:  45_000 ms
MAX_TOKENS: 4096
DEPENDS:  3.1a, 3.1b, 3.1c, 3.1d, 3.1e, 3.1f (JOIN)
```

### 1. READS

```
state.step_3_1a through state.step_3_1f — all 6 category outputs
```

### 2. PROMPT

**System prompt:**
```
You are synthesizing contributing factors across 6 categories. Your job:
1. Merge all factors into a single ranked list
2. Identify the PRIMARY factor (most significant)
3. Classify remaining as ENABLING
4. Identify cross-category factors (factors that span multiple categories)
5. Calculate systemic breadth

Output valid JSON. No commentary.
```

**User prompt:**
```
CONTRIBUTING FACTORS BY CATEGORY:

INFRASTRUCTURE: {JSON.stringify(state.step_3_1a, null, 2)}
PROCESS: {JSON.stringify(state.step_3_1b, null, 2)}
CODE: {JSON.stringify(state.step_3_1c, null, 2)}
DATA: {JSON.stringify(state.step_3_1d, null, 2)}
MONITORING: {JSON.stringify(state.step_3_1e, null, 2)}
EXTERNAL: {JSON.stringify(state.step_3_1f, null, 2)}

Synthesize all factors. Assign each a unique factor_id (F-001, F-002, etc.).

Output JSON:
{
  "factors": [
    {
      "factor_id": "F-001",
      "category": string,
      "description": string,
      "role": "PRIMARY" | "ENABLING",
      "nature": "POINT" | "SYSTEMIC",
      "evidence_ids": string[],
      "systemic_indicators": string[] | null,
      "cross_category": boolean,
      "cross_category_links": string[] | null
    }
  ],
  "primary_factor_id": string,
  "categories_with_factors": string[],
  "systemic_breadth": number,
  "cross_category_factors": string[]
}

Rules:
- Exactly 1 factor has role == "PRIMARY"
- primary_factor_id points to it
- categories_with_factors = unique categories that had factors
- systemic_breadth = len(categories_with_factors) (1 = narrow, 3+ = systemic)
- cross_category_factors = factor_ids that span >= 2 categories
- Must have >= 2 factors across >= 2 categories (minimum for useful analysis)
```

### 3. OUTPUT SCHEMA

```typescript
interface Step3_2aOutput {
  factors: Array<{
    factor_id: string;
    category: string;
    description: string;
    role: "PRIMARY" | "ENABLING";
    nature: "POINT" | "SYSTEMIC";
    evidence_ids: string[];
    systemic_indicators: string[] | null;
    cross_category: boolean;
    cross_category_links: string[] | null;
  }>;
  primary_factor_id: string;
  categories_with_factors: string[];
  systemic_breadth: number;
  cross_category_factors: string[];
}
```

### 4. VALIDATION (DOD)

```
CHECK 1: factors.length >= 2
  FAIL MESSAGE: "must have >= 2 contributing factors"

CHECK 2: categories_with_factors.length >= 2
  FAIL MESSAGE: "factors must span >= 2 categories"

CHECK 3: exactly 1 factor has role == "PRIMARY"
  FAIL MESSAGE: "exactly 1 PRIMARY factor required"

CHECK 4: primary_factor_id matches the PRIMARY factor's factor_id
  FAIL MESSAGE: "primary_factor_id mismatch"

CHECK 5: systemic_breadth == categories_with_factors.length
  FAIL MESSAGE: "systemic_breadth count mismatch"

CHECK 6: all evidence_ids exist in state.evidence_ledger
  FAIL MESSAGE: "evidence_id {id} not found"
```

### 5. WRITES

```
state.step_3_2a = output
state.steps_completed.push("3.2a")
state.step_durations["3.2a"] = elapsed_ms
```

---

## STEP 3.2b — Barrier Analysis (Swiss Cheese)

```
STEP_ID:  "3.2b"
TYPE:     LLM
MODEL:    opus
TIMEOUT:  60_000 ms
MAX_TOKENS: 4096
DEPENDS:  3.2a
```

### 1. READS

```
state.step_3_2a  — contributing factors
state.step_1_3   — signal summary (for monitor/deploy/test data)
```

### 2. PROMPT

**System prompt:**
```
You are performing Swiss Cheese barrier analysis for an incident.
Map every barrier that should have prevented this incident.
For each barrier: did it exist? Did it work? If not, why not?

An incident means multiple barriers failed simultaneously (holes aligned).
Your job is to find which holes aligned and why.

Output valid JSON. No commentary.
```

**User prompt:**
```
CONTRIBUTING FACTORS:
{JSON.stringify(state.step_3_2a, null, 2)}

SIGNAL SUMMARY:
{JSON.stringify(state.step_1_3, null, 2)}

Assess these 14 barriers:

1.  CODE_REVIEW         - Did PR review catch the issue?
2.  AUTOMATED_TESTS     - Did tests cover this failure mode?
3.  STAGING_VALIDATION  - Was it tested in staging first?
4.  CANARY_DEPLOY       - Was there canary/progressive rollout?
5.  MONITORING          - Did monitors detect before users?
6.  ALERTING            - Did alerts fire promptly?
7.  CIRCUIT_BREAKER     - Did circuit breakers limit blast radius?
8.  RATE_LIMITING       - Did rate limiting prevent overload?
9.  ROLLBACK_CAPABILITY - Could the change be quickly reverted?
10. RUNBOOK             - Did a runbook exist for this scenario?
11. ON_CALL_RESPONSE    - Was on-call notified and responded?
12. INPUT_VALIDATION    - Did input validation catch bad data?
13. DEPENDENCY_TIMEOUT  - Were dependency timeouts properly set?
14. GRACEFUL_DEGRADATION - Did the system degrade gracefully?

For each barrier: assess with finding, or mark "insufficient data to assess".
You must assess at least 8 of 14.

At least 1 barrier must be FAILED or MISSING (otherwise the incident
would not have reached users).

Output JSON:
{
  "barriers": [
    {
      "barrier_name": string,
      "existed": boolean | null,
      "effective": boolean | null,
      "assessment": "HELD" | "FAILED" | "MISSING" | "INSUFFICIENT_DATA",
      "detail": string,
      "evidence_id": string | null
    }
  ],
  "barriers_held": string[],
  "barriers_failed": string[],
  "barriers_missing": string[],
  "swiss_cheese_narrative": string,
  "assessed_count": number
}

swiss_cheese_narrative: 2-3 sentences explaining how the holes aligned.
```

### 3. OUTPUT SCHEMA

```typescript
interface Step3_2bOutput {
  barriers: Array<{
    barrier_name: string;
    existed: boolean | null;
    effective: boolean | null;
    assessment: "HELD" | "FAILED" | "MISSING" | "INSUFFICIENT_DATA";
    detail: string;
    evidence_id: string | null;
  }>;
  barriers_held: string[];
  barriers_failed: string[];
  barriers_missing: string[];
  swiss_cheese_narrative: string;
  assessed_count: number;
}
```

### 4. VALIDATION (DOD)

```
CHECK 1: assessed_count >= 8
  FAIL MESSAGE: "must assess >= 8 barriers"

CHECK 2: barriers_failed.length + barriers_missing.length >= 1
  FAIL MESSAGE: "at least 1 barrier must be FAILED or MISSING"

CHECK 3: swiss_cheese_narrative is non-empty and >= 50 chars
  FAIL MESSAGE: "swiss cheese narrative must be substantive"

CHECK 4: assessed_count == count of barriers where assessment != "INSUFFICIENT_DATA"
  FAIL MESSAGE: "assessed_count mismatch"

CHECK 5: barriers_held, barriers_failed, barriers_missing are consistent with barriers array
  FAIL MESSAGE: "barrier lists inconsistent"
```

### 5. WRITES

```
state.step_3_2b = output
state.steps_completed.push("3.2b")
state.step_durations["3.2b"] = elapsed_ms
```

---

## STEP 3.3 — 5 Whys Deep Dive

```
STEP_ID:  "3.3"
TYPE:     LLM+TOOLS
MODEL:    opus
TIMEOUT:  120_000 ms (may make multiple tool calls for evidence)
MAX_TOKENS: 6144
DEPENDS:  3.2a, 3.2b
```

### 1. READS

```
state.step_3_2a  — contributing factors (need primary factor)
state.step_3_2b  — barrier analysis (know which barriers failed)
```

### 2. PROMPT

**System prompt:**
```
You are performing a 5 Whys deep dive on the PRIMARY contributing factor.
This is evidence-gated: every "Why?" answer MUST have evidence. If you
cannot find evidence, you STOP and document why.

Speculation is NEVER acceptable. "Probably because..." is INVALID.
"Evidence E-3.3-001 shows connection pool at 100% utilization" is VALID.

If you need more data to answer a "Why?", specify a tool call. The runner
will execute it and provide the result.

At the deepest level, assess: POINT event or SYSTEMIC drift.

If the primary factor is POINT and there's an ENABLING factor with
nature=SYSTEMIC, perform an additional mini 5-Whys on that factor too.

Output valid JSON. No commentary.
```

**User prompt:**
```
PRIMARY CONTRIBUTING FACTOR:
{find factor with factor_id == state.step_3_2a.primary_factor_id from state.step_3_2a.factors}

ALL CONTRIBUTING FACTORS:
{JSON.stringify(state.step_3_2a.factors, null, 2)}

BARRIER ANALYSIS (which barriers failed → informs "why" questions):
{JSON.stringify(state.step_3_2b, null, 2)}

Perform 5 Whys on the primary factor. At each level:
1. State the "Why?" question
2. Provide the answer WITH evidence_id
3. If you need to call a tool for evidence, specify the tool and params

For tool calls you need, list them in "tool_requests" and I will provide results.

If you have enough evidence from existing findings, proceed without tool calls.

Output JSON:
{
  "primary_factor": string,
  "levels": [
    {
      "level": number,
      "question": string,
      "answer": string,
      "evidence_id": string,
      "evidence_source": "existing_ledger" | "new_tool_call",
      "tool_used": string | null
    }
  ],
  "stopped_at_level": number,
  "stopped_because": string | null,
  "drift_assessment": "POINT" | "SYSTEMIC",
  "drift_rationale": string,
  "drift_indicators": string[] | null,
  "enabling_factor_analysis": {
    "factor_id": string | null,
    "performed": boolean,
    "levels": [...] | null,
    "drift_assessment": "POINT" | "SYSTEMIC" | null
  } | null,
  "tool_requests": [
    { "tool": string, "params": object, "reason": string }
  ]
}

Rules:
- levels has >= 2 entries (minimum useful depth)
- Every level has evidence_id (from ledger or new)
- If stopped before 5: stopped_because is non-null
- drift_assessment at deepest level
- If SYSTEMIC: drift_indicators must list >= 1 indicator
- enabling_factor_analysis: performed if primary=POINT and ENABLING factor exists with nature=SYSTEMIC
```

**NOTE FOR RUNNER**: If the LLM returns tool_requests, execute those tools,
create evidence entries, then re-call the LLM with the tool results appended
to the user prompt. Maximum 3 rounds of tool requests.

### 3. OUTPUT SCHEMA

```typescript
interface Step3_3Output {
  primary_factor: string;
  levels: Array<{
    level: number;
    question: string;
    answer: string;
    evidence_id: string;
    evidence_source: "existing_ledger" | "new_tool_call";
    tool_used: string | null;
  }>;
  stopped_at_level: number;
  stopped_because: string | null;
  drift_assessment: "POINT" | "SYSTEMIC";
  drift_rationale: string;
  drift_indicators: string[] | null;
  enabling_factor_analysis: {
    factor_id: string | null;
    performed: boolean;
    levels: Array<{
      level: number;
      question: string;
      answer: string;
      evidence_id: string;
    }> | null;
    drift_assessment: "POINT" | "SYSTEMIC" | null;
  } | null;
}
```

### 4. EVIDENCE

```
For each level in output.levels where evidence_source == "new_tool_call":
  Create EvidenceEntry:
    evidence_id: level.evidence_id
    fact: "5 Whys L{level.level}: {level.answer}"
    source_tool: level.tool_used
    source_step: "3.3"
    event_timestamp: null
    collected_at: now()
    confidence: 1.0
  Append to state.evidence_ledger
```

### 5. VALIDATION (DOD)

```
CHECK 1: levels.length >= 2
  FAIL MESSAGE: "minimum 2 levels of depth"

CHECK 2: every level has evidence_id
  FAIL MESSAGE: "every level must have evidence"

CHECK 3: if stopped_at_level < 5, stopped_because is non-null
  FAIL MESSAGE: "early stop must have reason"

CHECK 4: drift_assessment is POINT or SYSTEMIC
  FAIL MESSAGE: "drift_assessment required"

CHECK 5: if drift_assessment == "SYSTEMIC", drift_indicators is non-null and length >= 1
  FAIL MESSAGE: "SYSTEMIC drift must list indicators"

CHECK 6: all evidence_ids exist in state.evidence_ledger
  FAIL MESSAGE: "evidence_id {id} not found"
```

### 6. WRITES

```
state.step_3_3 = output
state.steps_completed.push("3.3")
state.step_durations["3.3"] = elapsed_ms
```

---

## STEP 3.4 — Adversarial Challenge

```
STEP_ID:  "3.4"
TYPE:     LLM
MODEL:    opus
TIMEOUT:  60_000 ms
MAX_TOKENS: 4096
DEPENDS:  3.3
```

### 1. READS

```
state.step_2_3   — working diagnosis + confidence
state.step_2_4   — fault tree
state.step_3_2a  — contributing factors
state.step_3_2b  — barrier analysis
state.step_3_3   — 5 Whys
```

### 2. PROMPT

**System prompt:**
```
You are the adversarial challenger. Your job is to DESTROY the diagnosis.
Switch to skeptic role. Find everything wrong.

Four challenges:
1. CONTRADICTIONS — what evidence contradicts the diagnosis?
2. ALTERNATIVES — what other explanations haven't been explored?
3. ASSUMPTIONS — what assumptions were made? What if they're wrong?
4. COGNITIVE BIASES — anchoring, confirmation, availability, hindsight, narrative fallacy?

Your adjusted_confidence can NEVER go up. It can only go down or stay the same.

If the diagnosis HOLDS after all challenges, it's solid.
If it's WEAKENED or REJECTED, that's honest and valuable.

Output valid JSON. No commentary.
```

**User prompt:**
```
WORKING DIAGNOSIS:
{state.step_2_3.working_diagnosis}
Confidence: {state.step_2_3.capped_confidence} ({state.step_2_3.confidence_level})

FAULT TREE:
{JSON.stringify(state.step_2_4, null, 2)}

CONTRIBUTING FACTORS:
{JSON.stringify(state.step_3_2a.factors, null, 2)}

BARRIER ANALYSIS:
{JSON.stringify(state.step_3_2b, null, 2)}

5 WHYS:
{JSON.stringify(state.step_3_3, null, 2)}

Challenge this diagnosis. Be skeptical. Be thorough.

Confidence adjustment rules:
  Major contradiction found: -0.2
  Plausible alternative not explored: -0.1
  Critical assumption identified: -0.1
  Cognitive bias detected: -0.05 per bias
  Confidence cap from degradation: {state.step_1_3.confidence_cap}
  adjusted_confidence <= diagnosis_confidence (NEVER goes up)

Output JSON:
{
  "contradictions": [
    { "finding": string, "severity": "major" | "minor", "evidence_ids": string[] }
  ],
  "alternatives": [
    { "explanation": string, "plausibility": "high" | "medium" | "low", "why_not_explored": string }
  ],
  "assumptions": [
    { "assumption": string, "impact_if_wrong": string, "confidence_impact": number }
  ],
  "biases_checked": [
    {
      "bias": "anchoring" | "confirmation" | "availability" | "hindsight" | "narrative_fallacy",
      "detected": boolean,
      "detail": string
    }
  ],
  "diagnosis_confidence": number,
  "adjustments": [
    { "reason": string, "delta": number }
  ],
  "adjusted_confidence": number,
  "adjusted_confidence_level": "HIGH" | "MEDIUM" | "LOW" | "INSUFFICIENT",
  "verdict": "HOLDS" | "WEAKENED" | "REJECTED",
  "verdict_reasoning": string
}

Verdict rules:
  adjusted_confidence >= 0.7 AND no major contradictions → HOLDS
  adjusted_confidence >= 0.4 AND < 0.7 → WEAKENED
  adjusted_confidence < 0.4 OR major contradiction unresolved → REJECTED
```

### 3. OUTPUT SCHEMA

```typescript
interface Step3_4Output {
  contradictions: Array<{
    finding: string;
    severity: "major" | "minor";
    evidence_ids: string[];
  }>;
  alternatives: Array<{
    explanation: string;
    plausibility: "high" | "medium" | "low";
    why_not_explored: string;
  }>;
  assumptions: Array<{
    assumption: string;
    impact_if_wrong: string;
    confidence_impact: number;
  }>;
  biases_checked: Array<{
    bias: string;
    detected: boolean;
    detail: string;
  }>;
  diagnosis_confidence: number;
  adjustments: Array<{
    reason: string;
    delta: number;
  }>;
  adjusted_confidence: number;
  adjusted_confidence_level: "HIGH" | "MEDIUM" | "LOW" | "INSUFFICIENT";
  verdict: "HOLDS" | "WEAKENED" | "REJECTED";
  verdict_reasoning: string;
}
```

### 4. VALIDATION (DOD)

```
CHECK 1: contradictions.length >= 0 (attempted — can be empty if none found)
  (pass always — but CHECK 2 ensures the attempt)

CHECK 2: alternatives.length >= 1
  FAIL MESSAGE: "must consider at least 1 alternative"

CHECK 3: assumptions.length >= 2
  FAIL MESSAGE: "must list at least 2 assumptions"

CHECK 4: biases_checked.length >= 3
  FAIL MESSAGE: "must check at least 3 biases"

CHECK 5: adjusted_confidence <= diagnosis_confidence
  FAIL MESSAGE: "adjusted_confidence can NEVER increase"

CHECK 6: adjusted_confidence <= state.step_1_3.confidence_cap
  FAIL MESSAGE: "confidence exceeds degradation cap"

CHECK 7: verdict consistent with adjusted_confidence
  FAIL MESSAGE: "verdict inconsistent with confidence"

CHECK 8: sum of all adjustments.delta matches (adjusted_confidence - diagnosis_confidence)
  Allow tolerance of 0.01
  FAIL MESSAGE: "adjustment deltas don't sum correctly"
```

### 5. DECISION GATE (runner logic)

```python
def gate_3_4(state):
    verdict = state.step_3_4.verdict

    if verdict == "HOLDS":
        pass  # proceed to Phase 4
    elif verdict == "WEAKENED":
        state.flags.LOW_CONFIDENCE = True
    elif verdict == "REJECTED":
        state.flags.HUMAN_ESCALATION_RECOMMENDED = True
```

### 6. WRITES

```
state.step_3_4 = output
state.steps_completed.push("3.4")
state.step_durations["3.4"] = elapsed_ms
```

---

## STEP 3.5 — Compile Diagnosis Summary Package

```
STEP_ID:  "3.5"
TYPE:     CODE (no LLM — deterministic compilation)
TIMEOUT:  5_000 ms
DEPENDS:  3.4
```

### 1. READS

```
state.step_2_3   — working diagnosis (or synthetic on FAST PATH)
state.step_2_4   — fault tree (null on FAST PATH)
state.step_3_2a  — contributing factors
state.step_3_2b  — barrier analysis
state.step_3_3   — 5 Whys
state.step_3_4   — adversarial verdict
```

### 2. ALGORITHM (pseudocode)

```python
def execute_step_3_5(state):

    def truncate_prose(text, max_bytes=5120):
        """Truncate prose to max_bytes while preserving evidence_ids."""
        if len(text.encode('utf-8')) <= max_bytes:
            return text
        # Find all evidence_ids in text
        import re
        evidence_ids = re.findall(r'E-[\d.]+[a-f]?-\d{3}', text)
        # Truncate text
        truncated = text.encode('utf-8')[:max_bytes].decode('utf-8', errors='ignore')
        # Append any evidence_ids that were cut off
        missing_ids = [eid for eid in evidence_ids if eid not in truncated]
        if missing_ids:
            truncated += "\n[Truncated. Additional evidence: " + ", ".join(missing_ids) + "]"
        return truncated

    # Build sections
    working_diagnosis_section = {
        "diagnosis": state.step_2_3.working_diagnosis,
        "confidence": state.step_2_3.capped_confidence,
        "confidence_level": state.step_2_3.confidence_level,
        "route": state.route
    }

    fault_tree_section = state.step_2_4 if state.step_2_4 else {"skipped": True, "reason": "FAST_PATH"}

    contributing_factors_section = {
        "factors": state.step_3_2a.factors,
        "primary_factor_id": state.step_3_2a.primary_factor_id,
        "systemic_breadth": state.step_3_2a.systemic_breadth
    }

    barrier_analysis_section = {
        "barriers_held": state.step_3_2b.barriers_held,
        "barriers_failed": state.step_3_2b.barriers_failed,
        "barriers_missing": state.step_3_2b.barriers_missing,
        "swiss_cheese_narrative": truncate_prose(state.step_3_2b.swiss_cheese_narrative),
        "barriers": state.step_3_2b.barriers
    }

    depth_analysis_section = {
        "levels": state.step_3_3.levels,
        "drift_assessment": state.step_3_3.drift_assessment,
        "drift_rationale": truncate_prose(state.step_3_3.drift_rationale),
        "drift_indicators": state.step_3_3.drift_indicators,
        "enabling_factor_analysis": state.step_3_3.enabling_factor_analysis
    }

    adversarial_verdict_section = {
        "verdict": state.step_3_4.verdict,
        "adjusted_confidence": state.step_3_4.adjusted_confidence,
        "adjusted_confidence_level": state.step_3_4.adjusted_confidence_level,
        "contradictions": state.step_3_4.contradictions,
        "alternatives": state.step_3_4.alternatives,
        "assumptions": state.step_3_4.assumptions,
        "key_biases": [b for b in state.step_3_4.biases_checked if b.detected]
    }

    return {
        "working_diagnosis": working_diagnosis_section,
        "fault_tree": fault_tree_section,
        "contributing_factors": contributing_factors_section,
        "barrier_analysis": barrier_analysis_section,
        "depth_analysis": depth_analysis_section,
        "adversarial_verdict": adversarial_verdict_section,
        "confidence_cap": state.step_1_3.confidence_cap,
        "degradation_sources": state.step_1_3.failed_sources + state.step_1_3.degraded_sources,
        "flags": {
            "CHAOTIC_UNCERTAINTY": state.flags.CHAOTIC_UNCERTAINTY,
            "HUMAN_ESCALATION_RECOMMENDED": state.flags.HUMAN_ESCALATION_RECOMMENDED,
            "LOW_CONFIDENCE": state.flags.LOW_CONFIDENCE,
        }
    }
```

### 3. OUTPUT SCHEMA

```typescript
interface Step3_5Output {
  working_diagnosis: {
    diagnosis: string;
    confidence: number;
    confidence_level: string;
    route: string;
  };
  fault_tree: Step2_4Output | { skipped: true; reason: string };
  contributing_factors: {
    factors: array;
    primary_factor_id: string;
    systemic_breadth: number;
  };
  barrier_analysis: {
    barriers_held: string[];
    barriers_failed: string[];
    barriers_missing: string[];
    swiss_cheese_narrative: string;
    barriers: array;
  };
  depth_analysis: {
    levels: array;
    drift_assessment: string;
    drift_rationale: string;
    drift_indicators: string[] | null;
    enabling_factor_analysis: object | null;
  };
  adversarial_verdict: {
    verdict: string;
    adjusted_confidence: number;
    adjusted_confidence_level: string;
    contradictions: array;
    alternatives: array;
    assumptions: array;
    key_biases: array;
  };
  confidence_cap: number;
  degradation_sources: string[];
  flags: Record<string, boolean>;
}
```

### 4. VALIDATION (DOD)

```
CHECK 1: all 6 sections present
  FAIL MESSAGE: "all 6 sections required"

CHECK 2: total package size < 30KB (JSON.stringify length)
  FAIL MESSAGE: "package exceeds 30KB limit"

CHECK 3: working_diagnosis section has non-empty diagnosis string
  FAIL MESSAGE: "working diagnosis missing"
```

### 5. WRITES

```
state.step_3_5 = output
state.steps_completed.push("3.5")
state.step_durations["3.5"] = elapsed_ms
```

---

# PHASE 4 — COMMUNICATE

> 10 micro-steps. Cognitive goal: tell the story, document for learning.
> After this phase, we have the complete output package.

---

## STEP 4.1 — Narrative Timeline

```
STEP_ID:  "4.1"
TYPE:     LLM
MODEL:    opus
TIMEOUT:  60_000 ms
MAX_TOKENS: 4096
DEPENDS:  3.5
PARALLEL: GROUP 5 (runs simultaneously with 4.2, 4.4a, 4.4b)
```

### 1. READS

```
state.step_3_5   — diagnosis summary package
state.step_1_4   — IS/IS NOT matrix
```

### 2. PROMPT

**System prompt:**
```
You are writing the narrative timeline of an incident. This is NOT a log dump.
This is a STORY that a human will read and understand.

The reader should understand: what happened, when, why things happened
in the order they did, and why decisions made sense AT THE TIME
(Dekker's local rationality — avoid hindsight bias).

RULES:
- Zero blame language. NEVER use: "failed to", "should have", "neglected",
  "did not bother"
- Every event cites evidence_ids
- Must include "what went well" — at least 1 thing that worked
- Reads as a story, not a database query result

Output valid JSON. No commentary.
```

**User prompt:**
```
DIAGNOSIS SUMMARY:
{JSON.stringify(state.step_3_5, null, 2)}

IS / IS NOT MATRIX:
{JSON.stringify(state.step_1_4.dimensions, null, 2)}

Write:
1. A title for this incident (short, descriptive, no blame)
2. A 1-sentence summary
3. A chronological timeline of events
4. A prose narrative (2-4 paragraphs)
5. "What went well" — at least 1 thing

Output JSON:
{
  "title": string,
  "summary": string,
  "timeline": [
    {
      "timestamp": string,
      "event": string,
      "evidence_ids": string[],
      "event_type": "trigger" | "detection" | "response" | "escalation" | "resolution" | "context"
    }
  ],
  "narrative": string,
  "what_went_well": [
    {
      "item": string,
      "prevented": string,
      "evidence_ids": string[]
    }
  ]
}

timeline: sorted chronologically, >= 3 events.
narrative: 2-4 paragraphs, tells the story.
what_went_well: >= 1 item, each with what it PREVENTED (counterfactual).
```

### 3. OUTPUT SCHEMA

```typescript
interface Step4_1Output {
  title: string;
  summary: string;
  timeline: Array<{
    timestamp: string;
    event: string;
    evidence_ids: string[];
    event_type: "trigger" | "detection" | "response" | "escalation" | "resolution" | "context";
  }>;
  narrative: string;
  what_went_well: Array<{
    item: string;
    prevented: string;
    evidence_ids: string[];
  }>;
}
```

### 4. VALIDATION (DOD)

```
CHECK 1: timeline.length >= 3
  FAIL MESSAGE: "timeline must have >= 3 events"

CHECK 2: timeline is sorted by timestamp
  FAIL MESSAGE: "timeline must be chronological"

CHECK 3: every timeline event has >= 1 evidence_id
  FAIL MESSAGE: "every event must cite evidence"

CHECK 4: narrative length between 200 and 2000 chars
  FAIL MESSAGE: "narrative must be 200-2000 chars"

CHECK 5: narrative does NOT contain blame words:
  grep for /failed to|should have|neglected|did not bother/i → FAIL
  FAIL MESSAGE: "blame language detected in narrative"

CHECK 6: what_went_well.length >= 1
  FAIL MESSAGE: "must include at least 1 positive finding"

CHECK 7: every what_went_well item has a "prevented" explanation
  FAIL MESSAGE: "what went well items must explain what was prevented"
```

### 5. WRITES

```
state.step_4_1 = output
state.steps_completed.push("4.1")
state.step_durations["4.1"] = elapsed_ms

// IMPORTANT: As soon as 4.1 completes, the runner can start GROUP 6 (4.3a, 4.3b)
// without waiting for 4.2, 4.4a, 4.4b to complete.
```

---

## STEP 4.2 — Diagnosis Report

```
STEP_ID:  "4.2"
TYPE:     LLM
MODEL:    opus
TIMEOUT:  90_000 ms
MAX_TOKENS: 8192
DEPENDS:  3.5
PARALLEL: GROUP 5
```

### 1. READS

```
state.step_3_5          — diagnosis summary package
state.step_1_4          — IS/IS NOT matrix
state.step_1_5b         — domain classification
state.step_1_5d         — severity
```

### 2. PROMPT

**System prompt:**
```
You are writing the definitive diagnosis report for an incident.
This is the complete technical analysis document.

RULES:
- Every claim cites evidence_ids
- Marked "DRAFT — AI GENERATED, REQUIRES HUMAN REVIEW"
- Must include "what we don't know" (always non-empty)
- Must include "assumptions" (always non-empty)
- Must include "what went well" with evidence
- Must scan for non-obvious insights (see insight types below)
- Confidence explanation must show WHY, not just the number

Output valid JSON. No commentary.
```

**User prompt:**
```
DIAGNOSIS SUMMARY:
{JSON.stringify(state.step_3_5, null, 2)}

IS / IS NOT MATRIX:
{JSON.stringify(state.step_1_4.dimensions, null, 2)}

DOMAIN: {state.step_1_5b.domain}
SEVERITY: {state.step_1_5d.severity}

INSIGHT TYPES TO DETECT:
- DRIFTED_THRESHOLD: monitor threshold > 10x current baseline
- ORPHANED_MONITOR: monitor references unknown service/metric
- MISSING_BARRIER: standard barrier exists for peers but not this service
- COVERAGE_GAP: SLO doesn't cover the failure mode that occurred
- SILENT_FAILURE: errors started before monitor detected
- CORRELATION_WITHOUT_CAUSATION: change coincided but is demonstrably unrelated

Write the complete diagnosis report.

Output JSON:
{
  "is_is_not_summary": object,
  "working_diagnosis": string,
  "confidence": {
    "level": string,
    "score": number,
    "supporting": [{ "item": string, "evidence_ids": string[] }],
    "limiting": [{ "item": string, "impact": string }],
    "to_reach_high": string[]
  },
  "contributing_factors_summary": string,
  "barriers_summary": string,
  "depth_analysis_summary": string,
  "what_went_well": [{ "item": string, "evidence_ids": string[] }],
  "insights": [
    {
      "type": string,
      "description": string,
      "evidence_ids": string[],
      "action_recommendation": string,
      "status": "DETECTED" | "UNABLE_TO_CHECK"
    }
  ],
  "what_we_dont_know": string[],
  "assumptions": string[],
  "human_review_flag": "DRAFT — AI GENERATED, REQUIRES HUMAN REVIEW"
}
```

### 3. VALIDATION (DOD)

```
CHECK 1: what_we_dont_know is non-empty (>= 1 item)
  FAIL MESSAGE: "what we don't know must be non-empty"

CHECK 2: assumptions is non-empty (>= 1 item)
  FAIL MESSAGE: "assumptions must be non-empty"

CHECK 3: what_went_well has >= 1 item with evidence_ids
  FAIL MESSAGE: "must include what went well"

CHECK 4: insights covers all 6 insight types (each as DETECTED or UNABLE_TO_CHECK)
  FAIL MESSAGE: "must check all 6 insight types"

CHECK 5: human_review_flag == "DRAFT — AI GENERATED, REQUIRES HUMAN REVIEW"
  FAIL MESSAGE: "must be marked as draft"

CHECK 6: confidence.supporting has >= 1 item
  FAIL MESSAGE: "confidence must explain supporting evidence"

CHECK 7: confidence.to_reach_high is non-empty if confidence.level != "HIGH"
  FAIL MESSAGE: "must explain what would increase confidence"
```

### 4. WRITES

```
state.step_4_2 = output
state.steps_completed.push("4.2")
state.step_durations["4.2"] = elapsed_ms
```

---

## STEP 4.3a — Internal Communication

```
STEP_ID:  "4.3a"
TYPE:     LLM
MODEL:    sonnet
TIMEOUT:  30_000 ms
MAX_TOKENS: 1024
DEPENDS:  4.1 (ONLY — starts as soon as 4.1 completes)
PARALLEL: GROUP 6 (with 4.3b)
CONDITION: state.trigger.status == "ongoing" (skip if resolved)
```

### 1. READS

```
state.step_1_5d  — severity
state.step_4_1   — narrative timeline
```

### 2. PROMPT

**System prompt:**
```
You are drafting an internal Slack/Teams update for engineering.
Tone: factual, calm, zero speculation.

BANNED words: might, maybe, possibly, could be, we think, probably, perhaps.
If you use ANY of these words, the output will be REJECTED.

Output valid JSON. No commentary.
```

**User prompt:**
```
SEVERITY: {state.step_1_5d.severity}
TITLE: {state.step_4_1.title}
SUMMARY: {state.step_4_1.summary}
TIMELINE: {JSON.stringify(state.step_4_1.timeline, null, 2)}

Draft internal communication:
1. Summary line (< 280 chars) — for Slack thread title
2. Details (1-3 bullet points)
3. Current status
4. Next update ETA

Output JSON:
{
  "summary_line": string,
  "details": string[],
  "current_status": string,
  "next_update_eta": string
}

summary_line must be < 280 chars.
Zero speculative language.
```

### 3. VALIDATION (DOD)

```
CHECK 1: summary_line.length <= 280
  FAIL MESSAGE: "summary must be <= 280 chars"

CHECK 2: full output does NOT contain speculative words:
  /might|maybe|possibly|could be|we think|probably|perhaps/i → FAIL
  FAIL MESSAGE: "speculative language detected"

CHECK 3: details has 1-3 items
  FAIL MESSAGE: "details must have 1-3 items"
```

### 4. WRITES

```
state.step_4_3a = output
state.steps_completed.push("4.3a")
// If condition not met (resolved): state.step_4_3a = { skipped: true, reason: "incident resolved" }
```

---

## STEP 4.3b — External Communication

```
STEP_ID:  "4.3b"
TYPE:     LLM
MODEL:    sonnet
TIMEOUT:  30_000 ms
MAX_TOKENS: 1024
DEPENDS:  4.1
PARALLEL: GROUP 6 (with 4.3a)
CONDITION: state.step_1_5d.severity in ["P1", "P2"] AND state.trigger.status == "ongoing"
```

### 1. READS

```
state.step_1_5d  — severity
state.step_4_1   — narrative timeline
```

### 2. PROMPT

**System prompt:**
```
You are drafting a customer-facing status page update.
NO internal jargon. NO technical details.
Customers want to know: what's broken, are you working on it, when's the next update.

BANNED: pod, container, trace_id, p99, deploy, regression, upstream, downstream,
circuit breaker, rollback, Redis, Kafka, any technical infrastructure term.

Output valid JSON. No commentary.
```

**User prompt:**
```
SEVERITY: {state.step_1_5d.severity}
TITLE: {state.step_4_1.title}
SUMMARY: {state.step_4_1.summary}

Draft status page update:
1. Title (customer-friendly)
2. Body (2-3 sentences, zero jargon)
3. Status: investigating | identified | monitoring

Output JSON:
{
  "title": string,
  "body": string,
  "status": "investigating" | "identified" | "monitoring"
}
```

### 3. VALIDATION (DOD)

```
CHECK 1: body does NOT contain technical jargon:
  /pod|container|trace_id|p99|deploy|regression|upstream|downstream|circuit.breaker|rollback|redis|kafka/i → FAIL
  FAIL MESSAGE: "technical jargon detected in customer-facing comms"

CHECK 2: status is one of investigating, identified, monitoring
  FAIL MESSAGE: "invalid status"
```

### 4. WRITES

```
state.step_4_3b = output
// If condition not met: state.step_4_3b = { skipped: true, reason: "P3/P4 or resolved" }
```

---

## STEP 4.4a — Action Items

```
STEP_ID:  "4.4a"
TYPE:     LLM
MODEL:    sonnet
TIMEOUT:  45_000 ms
MAX_TOKENS: 4096
DEPENDS:  3.5
PARALLEL: GROUP 5
```

### 1. READS

```
state.step_3_5  — diagnosis summary package
```

### 2. PROMPT

**System prompt:**
```
You are generating action items from an incident diagnosis.
Every action links to a contributing factor or failed barrier.
No vague items. "Fix the bug" is not acceptable.
"Add connection pool size monitor for checkout-service with threshold at 80% capacity" is acceptable.

Output valid JSON. No commentary.
```

**User prompt:**
```
DIAGNOSIS SUMMARY:
{JSON.stringify(state.step_3_5, null, 2)}

Generate >= 3 action items. Each must:
- Link to a factor_id or barrier name
- Have a specific title (>= 15 chars)
- Be categorized

If drift_assessment == SYSTEMIC: at least 1 item must address the systemic issue.
Always include at least 1 monitoring-related item.

Output JSON:
{
  "actions": [
    {
      "title": string,
      "priority": "P1" | "P2" | "P3",
      "category": "CODE_FIX" | "ADD_MONITOR" | "TUNE_MONITOR" | "ADD_TEST" | "PROCESS_CHANGE" | "RUNBOOK" | "ARCHITECTURE" | "TRAINING",
      "linked_factor_id": string | null,
      "linked_barrier": string | null,
      "rationale": string,
      "addresses_systemic": boolean
    }
  ],
  "has_monitoring_item": boolean,
  "has_systemic_item": boolean
}
```

### 3. VALIDATION (DOD)

```
CHECK 1: actions.length >= 3
  FAIL MESSAGE: "must have >= 3 action items"

CHECK 2: every action.title.length >= 15
  FAIL MESSAGE: "action titles must be >= 15 chars"

CHECK 3: has_monitoring_item == true
  FAIL MESSAGE: "must include >= 1 monitoring action"

CHECK 4: if state.step_3_3.drift_assessment == "SYSTEMIC", has_systemic_item == true
  FAIL MESSAGE: "systemic drift requires systemic action item"

CHECK 5: every action has linked_factor_id or linked_barrier (at least one non-null)
  FAIL MESSAGE: "every action must link to a factor or barrier"
```

### 4. WRITES

```
state.step_4_4a = output
state.steps_completed.push("4.4a")
```

---

## STEP 4.4b — Monitoring Improvements

```
STEP_ID:  "4.4b"
TYPE:     LLM
MODEL:    sonnet
TIMEOUT:  45_000 ms
MAX_TOKENS: 3072
DEPENDS:  3.5, 1.2e (exception — needs raw monitor evidence)
PARALLEL: GROUP 5
```

### 1. READS

```
state.step_3_5     — diagnosis summary package
state.step_1_2e    — raw monitor evidence (exception to "Phase 4 only gets 3.5")
```

### 2. PROMPT

**System prompt:**
```
You are recommending monitoring improvements based on an incident diagnosis.
Two types of recommendations:
1. ADD: new monitors that should exist
2. TUNE: existing monitors that need adjustment

Each ADD must include a Datadog query hint.
Each TUNE must reference a real monitor_id from the evidence ledger.
Each must explain how it would have caught this incident EARLIER.

Output valid JSON. No commentary.
```

**User prompt:**
```
DIAGNOSIS SUMMARY:
{JSON.stringify(state.step_3_5, null, 2)}

MONITOR EVIDENCE (from Phase 1):
{JSON.stringify(state.step_1_2e, null, 2)}

Generate monitoring improvement recommendations.

Output JSON:
{
  "recommendations": [
    {
      "type": "ADD" | "TUNE",
      "name": string,
      "query_hint": string | null,
      "monitor_id": number | null,
      "current_issue": string | null,
      "suggested_change": string | null,
      "rationale": string,
      "would_have_caught": string
    }
  ]
}

Rules:
- >= 1 recommendation
- ADD items: must have query_hint (Datadog query syntax)
- TUNE items: must have monitor_id matching a real monitor from 1.2e evidence
- Every item: must have "would_have_caught" explaining earlier detection
```

### 3. VALIDATION (DOD)

```
CHECK 1: recommendations.length >= 1
  FAIL MESSAGE: "must have >= 1 recommendation"

CHECK 2: ADD items have non-null query_hint
  FAIL MESSAGE: "ADD recommendations must include query_hint"

CHECK 3: TUNE items have non-null monitor_id
  FAIL MESSAGE: "TUNE recommendations must include monitor_id"

CHECK 4: TUNE monitor_ids match real monitors from step 1.2e
  FAIL MESSAGE: "TUNE monitor_id does not match known monitor"

CHECK 5: every item has non-empty would_have_caught
  FAIL MESSAGE: "must explain how this would have caught the incident"
```

### 4. WRITES

```
state.step_4_4b = output
state.steps_completed.push("4.4b")
```

---

## STEP 4.3c — Postmortem Draft

```
STEP_ID:  "4.3c"
TYPE:     LLM
MODEL:    opus
TIMEOUT:  90_000 ms
MAX_TOKENS: 8192
DEPENDS:  4.1, 4.2, 4.4a, 4.4b (waits for GROUP 5 + GROUP 6)
```

### 1. READS

```
state.step_4_1   — narrative timeline
state.step_4_2   — diagnosis report
state.step_4_4a  — action items
state.step_4_4b  — monitoring recommendations
```

### 2. PROMPT

**System prompt:**
```
You are drafting a postmortem following the Google SRE format.
This is a DRAFT for human review, not a final document.

All claims must cite evidence_ids. Zero blame language.
Include action items and monitoring recommendations from prior steps.
Include a lessons learned section.

Output valid JSON. No commentary.
```

**User prompt:**
```
NARRATIVE: {JSON.stringify(state.step_4_1, null, 2)}
DIAGNOSIS REPORT: {JSON.stringify(state.step_4_2, null, 2)}
ACTION ITEMS: {JSON.stringify(state.step_4_4a, null, 2)}
MONITORING RECS: {JSON.stringify(state.step_4_4b, null, 2)}

Draft postmortem in Google SRE format.

Output JSON:
{
  "title": string,
  "date": string,
  "authors": ["HuGR Incident Diagnosis Chain"],
  "status": "DRAFT — AI GENERATED",
  "summary": string,
  "impact": {
    "duration": string,
    "users_affected": string,
    "revenue_impact": string,
    "sla_impact": string
  },
  "timeline": [{ "time": string, "event": string, "evidence_ids": string[] }],
  "contributing_factors": [{ "factor": string, "category": string, "evidence_ids": string[] }],
  "what_went_well": [string],
  "what_went_wrong": [string],
  "where_we_got_lucky": [string],
  "action_items": [{ "title": string, "priority": string, "owner": "TBD", "deadline": "TBD" }],
  "monitoring_improvements": [{ "description": string, "query_hint": string | null }],
  "lessons_learned": [string]
}
```

### 3. VALIDATION (DOD)

```
CHECK 1: status == "DRAFT — AI GENERATED"
  FAIL MESSAGE: "must be marked as draft"

CHECK 2: timeline has >= 3 events with evidence_ids
  FAIL MESSAGE: "timeline must have >= 3 evidenced events"

CHECK 3: action_items mirrors state.step_4_4a (same titles)
  FAIL MESSAGE: "action items must match"

CHECK 4: lessons_learned has >= 1 item
  FAIL MESSAGE: "must have lessons learned"

CHECK 5: narrative does NOT contain blame words
  FAIL MESSAGE: "blame language detected"
```

### 4. WRITES

```
state.step_4_3c = output
state.steps_completed.push("4.3c")
```

---

## STEP 4.5a — Audience Layer Generation

```
STEP_ID:  "4.5a"
TYPE:     LLM
MODEL:    sonnet
TIMEOUT:  45_000 ms
MAX_TOKENS: 2048
DEPENDS:  4.1, 4.2, 4.4a
```

### 1. READS

```
state.step_4_1   — narrative
state.step_4_2   — diagnosis report
state.step_4_4a  — action items
state.step_1_4   — IS/IS NOT matrix
```

### 2. PROMPT

**System prompt:**
```
You are generating audience-specific summaries for an incident diagnosis.
Two layers: EXECUTIVE and BUSINESS.
The TECHNICAL layer already exists in the diagnosis report.

EXECUTIVE: max 3 sentences. Zero jargon. Business impact in numbers.
BUSINESS: impact in business metrics, SLO implications, support forecast.

BANNED in both layers: pod, container, trace_id, p99, regression, upstream,
downstream, circuit breaker, Redis, Kafka, fault tree, Cynefin, archetype.

Output valid JSON. No commentary.
```

**User prompt:**
```
NARRATIVE: {JSON.stringify(state.step_4_1, null, 2)}
DIAGNOSIS: {JSON.stringify(state.step_4_2, null, 2)}
ACTIONS: {JSON.stringify(state.step_4_4a, null, 2)}
IS/IS NOT: {JSON.stringify(state.step_1_4.dimensions.business_impact, null, 2)}

Output JSON:
{
  "executive_summary": string,
  "business_summary": {
    "impact_metrics": string,
    "slo_implications": string,
    "support_ticket_forecast": string,
    "customer_communication_summary": string,
    "prevention_effort_estimate": string
  }
}

executive_summary: exactly 3 sentences.
  Sentence 1: what happened + duration
  Sentence 2: business impact ($ or user count)
  Sentence 3: current status + number of preventive actions
```

### 3. VALIDATION (DOD)

```
CHECK 1: executive_summary has exactly 3 sentences (count by period)
  Allow tolerance: 2-4 sentences
  FAIL MESSAGE: "executive summary must be ~3 sentences"

CHECK 2: executive_summary does NOT contain banned technical terms
  FAIL MESSAGE: "technical jargon in executive summary"

CHECK 3: executive_summary includes a number (quantified impact)
  FAIL MESSAGE: "executive summary must include quantified impact"

CHECK 4: all business_summary fields are non-empty
  FAIL MESSAGE: "all business summary fields required"

CHECK 5: business_summary does NOT contain banned technical terms
  FAIL MESSAGE: "technical jargon in business summary"
```

### 4. WRITES

```
state.step_4_5a = output
state.steps_completed.push("4.5a")
```

---

## STEP 4.5b — Final Assembly + Validation

```
STEP_ID:  "4.5b"
TYPE:     CODE (no LLM — deterministic assembly)
TIMEOUT:  10_000 ms
DEPENDS:  ALL Phase 4 steps (4.1, 4.2, 4.3a, 4.3b, 4.3c, 4.4a, 4.4b, 4.5a)
```

### 1. READS

```
ALL state.step_4_* outputs
state.evidence_ledger
state.run_id
state.trigger
state.route
state.steps_completed
state.steps_failed
state.steps_degraded
state.step_durations
state.flags
```

### 2. ALGORITHM (pseudocode)

```python
def execute_step_4_5b(state):

    # 1. CROSS-REFERENCE VALIDATION
    validation_errors = []

    # 1a. All evidence_ids cited in outputs exist in ledger
    ledger_ids = {e.evidence_id for e in state.evidence_ledger}
    all_cited_ids = extract_all_evidence_ids_from_outputs(state)
    missing_ids = all_cited_ids - ledger_ids
    if missing_ids:
        validation_errors.append(f"Missing evidence_ids: {missing_ids}")

    # 1b. Action items reference real factor_ids
    if state.step_4_4a:
        factor_ids = {f.factor_id for f in state.step_3_2a.factors}
        for action in state.step_4_4a.actions:
            if action.linked_factor_id and action.linked_factor_id not in factor_ids:
                validation_errors.append(f"Action references unknown factor: {action.linked_factor_id}")

    # 1c. Monitor tune recommendations reference real monitor_ids
    if state.step_4_4b:
        monitor_ids = {m.monitor_id for m in state.step_1_2e.alerting_monitors} if state.step_1_2e else set()
        for rec in state.step_4_4b.recommendations:
            if rec.type == "TUNE" and rec.monitor_id not in monitor_ids:
                validation_errors.append(f"TUNE references unknown monitor: {rec.monitor_id}")

    # 1d. Confidence is consistent across all outputs
    # (adversarial adjusted_confidence should be used in final output)

    # 2. ASSEMBLE FINAL PACKAGE
    ended_at = datetime.utcnow().isoformat() + "Z"
    duration_seconds = (parse_iso(ended_at) - parse_iso(state.started_at)).total_seconds()

    final_package = {
        # Deliverables
        "diagnosis_report": state.step_4_2,
        "postmortem_draft": state.step_4_3c,
        "comms_internal": state.step_4_3a if state.step_4_3a and not state.step_4_3a.get("skipped") else None,
        "comms_external": state.step_4_3b if state.step_4_3b and not state.step_4_3b.get("skipped") else None,
        "action_items": state.step_4_4a,
        "monitoring_recs": state.step_4_4b,
        "evidence_ledger": [e.__dict__ for e in state.evidence_ledger],

        # Audience layers
        "executive_summary": state.step_4_5a.executive_summary if state.step_4_5a else None,
        "business_summary": state.step_4_5a.business_summary if state.step_4_5a else None,
        "technical_layer": state.step_4_2,  # same as diagnosis_report

        # Narrative + timeline
        "title": state.step_4_1.title,
        "narrative": state.step_4_1,

        # Metadata
        "metadata": {
            "chain_run_id": state.run_id,
            "trigger": state.trigger.__dict__,
            "route_taken": state.route,
            "started_at": state.started_at,
            "ended_at": ended_at,
            "duration_seconds": round(duration_seconds, 1),
            "steps_completed": state.steps_completed,
            "steps_failed": state.steps_failed,
            "steps_degraded": state.steps_degraded,
            "step_durations": state.step_durations,
            "total_tool_calls": count_tool_calls(state),
            "total_evidence_ids": len(state.evidence_ledger),
            "final_confidence": state.step_3_4.adjusted_confidence if state.step_3_4 else None,
            "confidence_level": state.step_3_4.adjusted_confidence_level if state.step_3_4 else None,
            "degradation_factors": state.step_1_3.failed_sources + state.step_1_3.degraded_sources,
            "flags": state.flags.__dict__,
            "validation_errors": validation_errors,
            "human_review_status": "PENDING"
        },

        # HuGR branding
        "branding": {
            "header": f"HuGR Incident Diagnosis · {state.run_id} · {ended_at[:10]}",
            "footer": "Generated by HuGR · Evidence-backed · Human-reviewed",
            "draft_warning": "DRAFT — AI GENERATED, REQUIRES HUMAN REVIEW",
            "theme": "hugr_theme"  # placeholder until theme is defined
        }
    }

    return final_package
```

### 3. VALIDATION (DOD)

```
CHECK 1: all deliverables present (diagnosis_report, postmortem_draft, action_items, monitoring_recs, evidence_ledger)
  FAIL MESSAGE: "missing deliverables"

CHECK 2: all 3 audience layers present (executive, business, technical)
  FAIL MESSAGE: "missing audience layers"

CHECK 3: evidence_ledger has >= 1 entry
  FAIL MESSAGE: "evidence ledger is empty"

CHECK 4: metadata.human_review_status == "PENDING"
  FAIL MESSAGE: "must require human review"

CHECK 5: branding.draft_warning present
  FAIL MESSAGE: "must be marked as draft"

CHECK 6: validation_errors list is logged (warn if non-empty, but don't fail)
  If validation_errors is non-empty: log WARNING, do not fail the step
```

### 4. WRITES

```
state.step_4_5b = output
state.steps_completed.push("4.5b")
state.step_durations["4.5b"] = elapsed_ms

// CHAIN COMPLETE
// Return state.step_4_5b as the final output to the Ontology Flow UI
```

---

# CHAIN COMPLETE

```
The runner returns state.step_4_5b to the Ontology Flow UI.

The UI renders:
1. Executive summary (3 sentences, top of page)
2. IS/IS NOT matrix (the signature visual)
3. Confidence explanation
4. Timeline
5. Full diagnosis report (expandable)
6. Action items
7. Postmortem draft (expandable)
8. Evidence ledger (appendix, expandable)

All visual elements reference hugr_theme tokens.
Progress bar shows 100%.
Human review banner visible.

The output package is persisted to disk as immutable files:
  /runs/{run_id}/diagnosis_report.json
  /runs/{run_id}/postmortem.json
  /runs/{run_id}/comms_internal.json
  /runs/{run_id}/comms_external.json
  /runs/{run_id}/action_items.json
  /runs/{run_id}/monitoring_recs.json
  /runs/{run_id}/evidence_ledger.json
  /runs/{run_id}/metadata.json
  /runs/{run_id}/executive_summary.txt
  /runs/{run_id}/business_summary.json
```

---

## Appendix A — Model Selection per Step

```
OPUS (complex reasoning, synthesis, adversarial):
  1.4   IS/IS NOT analysis (7 dimensions, cross-coherence)
  2.1   Differential diagnosis (hypothesis generation)
  2.3   Hypothesis elimination (Bayesian reasoning)
  2.4   Fault tree (AND/OR decomposition)
  3.2a  Factor synthesis (cross-category)
  3.2b  Barrier analysis (Swiss Cheese)
  3.3   5 Whys (deep causal reasoning)
  3.4   Adversarial challenge (skeptic role)
  4.1   Narrative timeline (story writing)
  4.2   Diagnosis report (comprehensive)
  4.3c  Postmortem (full document)

SONNET (data extraction, classification, formatting):
  1.1   Alert identity (tool results → structure)
  1.2a-f Gather signals (tool results → findings)
  1.5b  Cynefin classification
  1.5c  Pattern matching
  1.5d  Severity classification
  2.2a-d Hypothesis testing (tool results → verdict)
  3.1a-f Contributing factors (single category analysis)
  4.3a  Internal comms (short format)
  4.3b  External comms (short format)
  4.4a  Action items
  4.4b  Monitoring improvements
  4.5a  Audience layers

CODE (deterministic, no LLM):
  1.3   Compile signal summary
  1.5e  Decision gate
  3.5   Compile diagnosis summary
  4.5b  Final assembly + validation
```

---

## Appendix B — Tool Usage Map

```
STEP     TOOLS USED
─────    ──────────
1.1      monitor_detail, service_health, monitor_list, log_search, trace_search
1.2a     detect_anomalies, compare_periods, error_analysis
1.2b     log_errors, log_patterns, log_anomalies
1.2c     trace_errors, latency_breakdown, p99_deep_dive, slow_db_queries
1.2d     what_changed, deploy_impact
1.2e     monitor_list, slo_status
1.2f     dependency_map, external_calls
1.4      slo_status, error_analysis
2.2a-d   (dynamic — from hypothesis predictions)
3.3      (dynamic — from 5 Whys investigation needs)

Total unique tools: ~20
Total tool calls per run: ~25-40 (varies by route and loop)
```

---

## Appendix C — Timeframe Mapping Helper

```
function map_lookback_to_timeframe(lookback_minutes: number): string {
  if (lookback_minutes <= 5)    return "5m";
  if (lookback_minutes <= 15)   return "15m";
  if (lookback_minutes <= 60)   return "1h";
  if (lookback_minutes <= 360)  return "6h";
  if (lookback_minutes <= 1440) return "24h";
  return "7d";
}
```

---

## Appendix D — Evidence ID Reference

```
FORMAT: E-{step_id}-{sequence:03d}

STEPS THAT CREATE EVIDENCE (tool access):
  1.1       E-1.1-001, E-1.1-002, ...
  1.2a      E-1.2a-001, E-1.2a-002, ...
  1.2b      E-1.2b-001, ...
  1.2c      E-1.2c-001, ...
  1.2d      E-1.2d-001, ...
  1.2e      E-1.2e-001, ...
  1.2f      E-1.2f-001, ...
  1.4       E-1.4-001, ... (from supplementary tool calls)
  2.2a      E-2.2a-001, ...
  2.2b      E-2.2b-001, ...
  2.2c      E-2.2c-001, ...
  2.2d      E-2.2d-001, ...
  3.3       E-3.3-001, ... (from deep investigation tool calls)

STEPS THAT ONLY CITE EVIDENCE (no creation):
  All other steps reference existing evidence_ids only.
```
