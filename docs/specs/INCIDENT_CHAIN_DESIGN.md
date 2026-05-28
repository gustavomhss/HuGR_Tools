# Incident Diagnosis Chain — Design Document v1.5

> **Status**: Design (pre-spec)
> **Purpose**: Formalize every cognitive micro-step, its theoretical
> justification, its inputs/outputs, its DOD, its dependencies,
> and its parallelization safety.
>
> This document describes WHAT the chain thinks and WHY.
> It does not describe HOW it runs.

---

## Design Principles

1. **One thought per step.** If a step does two things, it's two steps.
2. **Every step has a DOD.** If you can't define "done well", you can't validate.
3. **Every claim has a source.** No source = not valid. No exceptions.
4. **Parallelize everything safe.** If two steps don't depend on each other, they run simultaneously.
5. **Fail narrow, not wide.** A failed step doesn't kill the chain. It marks its output as degraded and continues with what it has.
6. **Depth adapts.** Simple incidents don't run 40 steps. Cynefin classification gates the depth.
7. **Context is managed.** Each step declares exactly which prior outputs it needs. No step receives the entire accumulated context.
8. **Evidence is a ledger.** Every fact gets an evidence ID. Downstream steps cite IDs, not strings. The checker validates IDs against the ledger.
9. **Degradation propagates.** Failed data sources reduce max achievable confidence downstream. The chain knows what it doesn't know.

---

## Evidence Ledger

The evidence ledger is a running data structure that accumulates across all steps.

```
LEDGER ENTRY:
  evidence_id:    "E-{step}-{seq}"  # step-prefixed, e.g., E-1.2a-001, E-2.2b-003
  fact:           string            # the data point
  source_tool:    string            # which toolkit tool returned it
  source_step:    string            # which chain step created it
  event_timestamp: ISO8601          # when the evidenced event OCCURRED
  collected_at:   ISO8601           # when the chain collected this evidence
  confidence:     1.0               # 1.0 for tool data, lower for inferred

NOTE: Timeline construction uses event_timestamp.
      Audit trail uses collected_at.

ID FORMAT: Evidence IDs include step prefix to prevent collision
  during parallel execution. E.g., E-1.2a-001, E-1.2c-003, E-2.2b-001.
  This eliminates coordination needs between parallel steps.

RULES:
  - Steps with tool access CREATE entries: 1.1, 1.2x, 1.4, 2.2x, 3.3
  - Analysis-only steps CITE entries by evidence_id (never create)
  - CHECKER validates that every cited evidence_id exists in the ledger
  - CHECKER validates that the fact cited matches the ledger entry
  - The complete ledger IS the audit trail
  - No evidence = no claim. Claims without evidence_ids are invalid.
```

---

## Context Window Management

Each step declares which prior outputs it needs via `context_keys`.
Steps never receive the full accumulated context.

```
RULES:
  - Gather steps (1.2x): receive only step 1.1 output (~small)
  - IS/IS NOT step (1.4): receives only step 1.3 output (compiled summary)
  - Phase 2 steps: receive IS/IS NOT matrix + pattern matches (~medium)
  - Phase 3 steps: receive working diagnosis + fault tree (~medium)
  - Phase 4 steps: receive diagnosis summary package (3.5), NOT raw data
  - Max raw tool output per step: 50 entries or 10KB, whichever is smaller
  - Exceeding max: truncate by relevance (highest severity first)

TRUNCATION STRATEGY (applied in gather steps):
  - Log errors: top 20 by count
  - Trace errors: top 10 by count, keep sample trace_id
  - Metric anomalies: top 15 by deviation magnitude
  - Monitor list: only triggered/warn monitors (skip OK)
  - Changes: all (usually < 10 in 2h window)
```

---

## Degradation Propagation

When data sources fail, downstream confidence is affected.

```
SIGNAL SOURCES (6 total):
  metrics, logs, traces, changes, monitors, dependencies

CONFIDENCE IMPACT:
  All 6 healthy:       max confidence = 1.0 (uncapped)
  1 source degraded:   max confidence = 0.9
  2 sources degraded:  max confidence = 0.8
  3 sources degraded:  max confidence capped at MEDIUM (0.7)
  4+ sources degraded: max confidence capped at LOW (0.5)

PROPAGATION:
  Step 1.3 (compile) calculates degradation_factor from failed 1.2x steps
  Every subsequent confidence score is min(calculated_confidence, degradation_cap)
  Final report includes "confidence limited by: [list of failed sources]"

DESIGN DECISION: Degradation penalty is uniform per source, not weighted by
relevance to diagnosis. This is conservative (may understate confidence for
irrelevant source failures) but avoids circular dependency (relevance depends
on diagnosis which depends on confidence). A future version may implement
weighted degradation after diagnosis is established.
```

---

## Parallelization Rules

```
SAFE to parallelize:
  - Steps that read DIFFERENT data sources
  - Steps that analyze DIFFERENT dimensions of the same data
  - Steps that produce INDEPENDENT outputs

NOT SAFE to parallelize:
  - Steps where output of A is input of B
  - Steps where B's tool calls depend on findings from A
  - Steps that update the same hypothesis/confidence

Notation:
  →  sequential (B depends on A)
  ‖  parallel (A and B are independent)
  ⊕  join (wait for all parallel branches before proceeding)
```

---

## Trigger Input

```
REQUIRED (at least one):
  monitor_id:       string | null
  service_name:     string | null
  symptom:          string | null     # "API returning 500s since 14:00"

OPTIONAL:
  environment:      string | "prod"
  lookback_minutes: number | 30
  status:           "ongoing" | "resolved" | "unknown"

INVARIANT: at least one of monitor_id, service_name, symptom is non-null

STATUS AFFECTS:
  ongoing:   short lookback (30min), comms drafts generated, urgency high
  resolved:  long lookback (hours/days), no comms drafts, focus on learning
  unknown:   defaults to ongoing behavior
```

---

## Output Format

The chain produces a structured output package containing:

```
DELIVERABLES:
  diagnosis_report:     Markdown      # structured report with all findings
  postmortem_draft:     Markdown      # Google SRE format, ready for review
  comms_internal:       Plain text    # Slack-ready, < 280 char summary + details
  comms_external:       Plain text    # Status page update (P1/P2 only)
  action_items:         JSON          # structured, importable to Jira/Linear
  monitoring_recs:      JSON          # structured, includes Datadog query hints
  evidence_ledger:      JSON          # complete audit trail, every fact sourced

METADATA:
  chain_run_id:         UUID
  trigger:              object        # original input
  route_taken:          string        # FAST_PATH / STANDARD_PATH / CHAOTIC_PATH
  steps_completed:      string[]
  steps_failed:         string[]
  steps_degraded:       string[]
  total_tool_calls:     number
  total_evidence_ids:   number
  final_confidence:     number
  confidence_level:     string
  degradation_factors:  string[]
  duration_seconds:     number
  human_review_status:  "PENDING"

STORAGE:
  All outputs persisted to disk as individual files in a run directory.
  Evidence ledger is the source of truth for all claims.
  Each run is immutable after completion — no retroactive edits.
```

---

## Chain Overview

```
PHASE 1 — PERCEIVE (13 micro-steps)

  1.1 Resolve alert identity

  ┌─ 1.2a Gather metrics           ─┐
  ├─ 1.2b Gather logs               │
  ├─ 1.2c Gather traces             │ PARALLEL GROUP 1
  ├─ 1.2d Gather recent changes     │ (6 independent data sources)
  ├─ 1.2e Gather monitors & SLOs    │
  ├─ 1.2f Gather dependency signals ─┘

  1.3 ⊕ Compile signal summary (CODE, not LLM)

  1.4 IS/IS NOT: Full multi-dimensional analysis (single LLM call)
      — WHAT, WHERE, WHEN, SCOPE, PATTERN, CHANGE CORRELATION, BUSINESS IMPACT
      (replaces 6 parallel steps 1.4a-f from v1.1 — saves 5 LLM calls,
       improves cross-dimensional coherence)

  ┌─ 1.5b Classify domain (Cynefin)     ─┐
  ├─ 1.5c Pattern match (RPD archetypes)  │ PARALLEL GROUP 2
  ├─ 1.5d Classify severity              ─┘

  1.5e ⊕ Decision gate

  ├─ SIMPLE + prior >= 0.8 → FAST PATH (working diagnosis = archetype + evidence → specific statement)
  ├─ CHAOTIC → flag human escalation + continue with uncertainty marker
  └─ Otherwise → Phase 2


PHASE 2 — COMPREHEND (7 micro-steps)

  2.1 Generate differential diagnosis (3-5 hypotheses)

  ┌─ 2.2a Test hypothesis H1  ─┐
  ├─ 2.2b Test hypothesis H2   │ PARALLEL GROUP 3
  ├─ 2.2c Test hypothesis H3   │ (independent investigations)
  ├─ 2.2d Test hypothesis H4/5 ─┘

  2.3 ⊕ Eliminate hypotheses → decision gate

  2.4 Build fault tree


PHASE 3 — DIAGNOSE (11 micro-steps)

  ┌─ 3.1a Contributing factors: INFRASTRUCTURE  ─┐
  ├─ 3.1b Contributing factors: PROCESS           │
  ├─ 3.1c Contributing factors: CODE              │ PARALLEL GROUP 4
  ├─ 3.1d Contributing factors: DATA              │ (6 independent categories)
  ├─ 3.1e Contributing factors: MONITORING        │
  ├─ 3.1f Contributing factors: EXTERNAL         ─┘

  3.2a ⊕ Synthesize contributing factors
  3.2b Barrier analysis (Swiss Cheese)

  3.3 5 Whys deep dive (sequential by nature)

  3.4 Adversarial challenge

  3.5 Compile Diagnosis Summary Package (CODE, not LLM)


PHASE 4 — COMMUNICATE (10 micro-steps)

  ┌─ 4.1 Narrative timeline  ─┐
  ├─ 4.2 Diagnosis report     │ PARALLEL GROUP 5
  ├─ 4.4a Action items        │ (4 independent outputs from diagnosis summary)
  ├─ 4.4b Monitoring recs    ─┘

  ┌─ 4.3a Comms: internal    ─┐ PARALLEL GROUP 6
  ├─ 4.3b Comms: external    ─┘ (need 4.1 only, start as soon as 4.1 completes)

  4.3c Postmortem draft (needs 4.1 + 4.2 + 4.4a + 4.4b)

  4.5a Audience layer generation (LLM — executive + business summaries)
  4.5b ⊕ Final assembly + validation (CODE)


TOTAL: 41 micro-steps
  LLM steps: 36
  CODE steps: 5 (1.3, 1.5e, 3.5, 4.5b, + 1.5e emits time estimate)
  Parallel groups: 6
  Steps in parallel: 25
  Sequential steps: 16
  Effective critical path: ~19 steps (with full parallelization)
```

---

## PHASE 1 — PERCEIVE

> **Cognitive goal**: Build accurate situation awareness.
> See the world as it is. No interpretation yet.
> **Theoretical basis**: Endsley SA Level 1 (perception of elements)

---

### Step 1.1 — Resolve Alert Identity

> **Framework**: Google SRE Problem Report

**Cognitive task**: Understand what triggered this investigation.
Convert the raw trigger (monitor ID, service name, or free-text symptom)
into a structured understanding of what we're looking at.

**Input**: Raw trigger
**Output**: Normalized alert identity — what fired, which service, which environment, incident status (ongoing/resolved)
**Context keys**: (none — entry point)
**Tools needed**: `monitor_detail` (if monitor_id), `service_health` (if service_name)

**Symptom-only trigger handling**: When trigger has only `symptom` text (no monitor_id, no service_name):
- Use `log_search(symptom_text)` and `trace_search(symptom_text)` to identify the affected service
- Extract service_name from matching logs/traces
- If no service can be identified: flag as "unresolved_service" and proceed with symptom text as primary context

**DOD**:
- Service under investigation identified by name
- Environment (prod/staging) identified
- Incident status (ongoing/resolved) determined
- If monitor triggered: query and thresholds captured
- If only symptom: preserved verbatim
- If trigger is symptom-only: service identification attempted via log/trace search
- Every data point has evidence_id in ledger
- If tools fail: marked degraded, symptom preserved as only context

**Dependencies**: None
**Parallelizable**: No (entry point)

---

### Steps 1.2a-f — Gather Signals (PARALLEL GROUP 1)

> **Framework**: Google SRE Examine
>
> Six independent data gathering steps. Each queries a different signal
> domain. All run simultaneously — independent APIs, independent outputs.

#### Step 1.2a — Gather Metric Signals

**Cognitive task**: What do the numbers say?

**Input**: Service + environment + timeframe (from 1.1)
**Output**: Metric anomalies, significant deltas, current vs baseline
**Context keys**: [1.1]
**Tools needed**: `detect_anomalies`, `compare_periods`, `error_analysis`

**Truncation**: Max 15 anomalies, sorted by deviation magnitude.

**DOD**:
- >= 1 metric source consulted
- Each finding: metric name, current, baseline, delta, evidence_id
- If all tools fail: output = { degraded: true, reason: "..." }

---

#### Step 1.2b — Gather Log Signals

**Cognitive task**: What are the logs screaming about?

**Input**: Service + environment + timeframe (from 1.1)
**Output**: Error messages, frequency, patterns, anomalous volumes
**Context keys**: [1.1]
**Tools needed**: `log_errors`, `log_patterns`, `log_anomalies`

**Truncation**: Max 20 error entries by count. Messages truncated to 200 chars.

**DOD**:
- Error messages with count and first/last seen
- Dominant error pattern identified (if exists)
- Messages truncated (no PII risk)
- Each finding has evidence_id

---

#### Step 1.2c — Gather Trace Signals

**Cognitive task**: Where is time spent? What's failing at request level?

**Input**: Service + environment + timeframe (from 1.1)
**Output**: Error traces by type, latency breakdown, bottleneck
**Context keys**: [1.1]
**Tools needed**: `trace_errors`, `latency_breakdown`, `p99_deep_dive`, `slow_db_queries`

**Truncation**: Max 10 error types. Latency breakdown by component (top 5).

**DOD**:
- Error types with count and sample trace_id (clickable)
- Latency breakdown by component with percentages
- Bottleneck identified if latency issue
- Each finding has evidence_id

---

#### Step 1.2d — Gather Recent Changes

**Cognitive task**: Did someone change something?

**Input**: Service + environment + wider timeframe (2h) (from 1.1)
**Output**: Deploys, config changes, infra events with timestamps
**Context keys**: [1.1]
**Tools needed**: `what_changed`, `deploy_impact`

**Truncation**: Usually < 10 changes in 2h. No truncation needed.

**DOD**:
- Changes listed chronologically
- If deploy found: before/after metric comparison included
- If no changes: explicitly stated (important negative)
- Each finding has evidence_id

---

#### Step 1.2e — Gather Monitor & SLO State

**Cognitive task**: What else is alerting? Are SLOs burning?

**Input**: Service + environment (from 1.1)
**Output**: Related monitors (triggered/ok), SLO burn rates
**Context keys**: [1.1]
**Tools needed**: `monitor_list`, `slo_status`

**Truncation**: Only triggered/warn monitors (skip OK). All SLOs included.

**DOD**:
- Count of monitors in alert/warn/ok
- SLO status with remaining error budget
- Each finding has evidence_id

---

#### Step 1.2f — Gather Dependency Signals

**Cognitive task**: Is this service's problem actually coming from upstream/downstream?

**Input**: Service + environment (from 1.1)
**Output**: Dependency health, upstream/downstream status
**Context keys**: [1.1]
**Tools needed**: `trace_map`, `dependency_map`

**Truncation**: Direct dependencies only (1 hop). Max 10.

**DOD**:
- Direct dependencies listed with health status
- If upstream service is unhealthy: flagged prominently
- If all dependencies healthy: explicitly stated
- Each finding has evidence_id

**Why this step was added (v1.1)**: The v1.0 design assumed single-service
incidents. In reality, ~30% of incidents are caused by upstream dependencies.
Without this step, the chain would chase the wrong service.

---

**PARALLEL GROUP 1**: Steps 1.2a through 1.2f run simultaneously.
All depend only on 1.1. None depend on each other.
6 tool-heavy steps reduced to the latency of the slowest one.

---

### Step 1.3 — Compile Signal Summary

> **Framework**: Endsley SA Level 1 completion
>
> **THIS IS CODE, NOT LLM.** Mechanical merge of 6 outputs.
> No interpretation. No hypothesis. Just structured merging.

**Type**: CODE (deterministic)

**Cognitive task**: Merge all 1.2x outputs into single structure.
Calculate degradation factor from failed steps.
Tag data gaps.

**Input**: All 1.2a-f outputs (join)
**Output**: Compiled signal summary + degradation_factor + data_gaps list

**Degradation calculation**:
```
failed_sources = count of 1.2x steps with degraded: true
degradation_factor = failed_sources / 6
confidence_cap = 1.0 - (failed_sources * 0.15)
  # 0 failed -> cap 1.0
  # 1 failed -> cap 0.85
  # 2 failed -> cap 0.70
  # 3+ failed -> cap 0.55 (LOW)
```

**DOD**:
- All successful 1.2x outputs merged
- Failed steps listed in data_gaps
- degradation_factor calculated
- confidence_cap set
- Zero interpretation (mechanical merge only)
- Total evidence_ids count logged

**Dependencies**: Waits for ALL 1.2x (join)
**Parallelizable**: No (join point)

---

### Step 1.4 — IS / IS NOT Analysis (Consolidated)

> **Framework**: Kepner-Tregoe Problem Analysis
>
> All seven dimensions analyzed in a single LLM call. This replaces the
> six parallel steps (1.4a-f) from v1.1. Single-call analysis saves 5 LLM
> calls and improves cross-dimensional coherence — dimensions inform each
> other (e.g., WHERE informs SCOPE, WHEN informs PATTERN).

**Cognitive task**: Analyze the signal summary across seven dimensions to
build the complete IS/IS NOT matrix. For each dimension, determine what IS
happening vs what IS NOT, with evidence.

**Input**: Signal summary (from 1.3)
**Output**: Complete IS/IS NOT matrix with 7 dimensions, each with evidence_ids
**Context keys**: [1.3]
**Tools needed**: `slo_status`, `error_analysis` (for BUSINESS IMPACT dimension)

**Dimensions analyzed**:

1. **WHAT** — What IS the problem? What IS NOT? Which symptoms, endpoints, features,
   error types are affected vs not?

2. **WHERE** — Where IS the problem? Where IS NOT? Regions, environments, hosts,
   pods, services.

3. **WHEN** — When did it start? Continuous or intermittent? When does it happen vs not?
   Onset time, pattern classification: continuous, intermittent, periodic, escalating, unknown.

4. **SCOPE** (HOW MUCH) — How much is affected? Percentage of traffic? Which user
   segments? Quantitative blast radius. Comparison to baseline. What IS NOT affected
   (the healthy part).

5. **PATTERN** — What pattern does the problem follow? Growing? Shrinking? Oscillating?
   Stable? Correlated with traffic? Pattern classification: growing, shrinking, stable,
   oscillating, stepped, unknown.

6. **CHANGE CORRELATION** — Does the problem correlate with any recent change? Deploy?
   Config change? Infra event? Or is there NO change correlation? If correlation: change
   timestamp vs onset timestamp. If no correlation: explicitly stated (important negative).

7. **BUSINESS IMPACT** — Users affected estimate. Requests failed estimate. Revenue risk
   estimate. SLA/SLO breach risk. Evidence from slo_status and error_analysis tools.

**DOD**:
- All 7 dimensions present in output
- Each dimension has IS and IS NOT statements
- IS NOT adds information (not just negation of IS)
- Each dimension has evidence_ids from ledger
- WHAT: specific affected vs unaffected endpoints/features/error types cited
- WHERE: specific affected vs unaffected locations/services cited
- WHEN: onset time identified (or marked unknown); pattern classified
- SCOPE: quantitative impact measurement with baseline comparison
- PATTERN: behavioral pattern classified with evidence
- CHANGE CORRELATION: correlation or non-correlation explicitly stated with timestamps
- BUSINESS IMPACT: users affected, requests failed, revenue risk, SLA/SLO breach risk assessed
- Cross-dimensional coherence verified (e.g., WHEN onset aligns with CHANGE CORRELATION timestamps)

**Dependencies**: Step 1.3
**Parallelizable**: No (single step)

**Why consolidated from 6 steps (v1.2)**: PATTERN is about the problem's behavior.
CHANGE CORRELATION is about whether an external event triggered it. These are
cognitively different questions — but in practice, analyzing them together in one
structured call produces better cross-dimensional coherence and saves 5 LLM calls.
The DOD validates each dimension individually, preserving rigor.

**Note**: Step 1.4 is a HYBRID step — primarily analysis of the signal summary
(1.3), but makes supplementary tool calls (slo_status, error_analysis) for the
BUSINESS IMPACT dimension when that data is not already in the signal summary.
This is intentional: business impact requires SLO burn rate data that may not have
been captured as metric anomalies in step 1.2a.

---

### Steps 1.5b-d — Classification (PARALLEL GROUP 2)

> Three independent classification tasks on the IS/IS NOT matrix.
> Each applies a different framework. Parallelizable.

#### Step 1.5b — Classify Domain (Cynefin)

> **Framework**: Cynefin (Snowden)

**Cognitive task**: What type of problem is this?
Determines how deep the chain goes.

**Input**: IS/IS NOT matrix (from 1.4)
**Output**: Cynefin domain + diagnostic depth
**Context keys**: [1.4]

**Classification criteria**:
```
SIMPLE:
  - Single strong correlation with high confidence
  - Single service affected
  - No contradictions in IS/IS NOT
  - Any engineer would immediately say "it's this"
  -> diagnostic_depth: minimal

COMPLICATED:
  - Correlations exist but multiple possible explanations
  - OR multiple services affected
  - OR cause-effect plausible but not conclusive
  -> diagnostic_depth: standard

COMPLEX:
  - No clear correlations
  - OR IS/IS NOT has UNKNOWN in >= 3 dimensions
  - OR pattern is novel (no archetype match)
  - Cause-effect only visible in retrospect
  -> diagnostic_depth: deep

CHAOTIC:
  - Multiple unrelated failures simultaneously
  - OR IS/IS NOT shows contradictions across dimensions
  - OR system in cascading failure state
  -> diagnostic_depth: exploratory
```

**Note**: Correlation does not equal causation. A strong temporal correlation suggests
SIMPLE or COMPLICATED, but confirmation requires Phase 2 testing.

**DOD**:
- Domain is SIMPLE/COMPLICATED/COMPLEX/CHAOTIC
- Rationale cites IS/IS NOT evidence_ids
- Diagnostic depth set accordingly

---

#### Step 1.5c — Pattern Match (RPD Archetypes)

> **Framework**: RPD (Gary Klein) — Recognition-Primed Decision

**Cognitive task**: Match the IS/IS NOT evidence against known incident
archetypes. This is pattern recognition — generating starting hypotheses.

**Input**: IS/IS NOT matrix (from 1.4)
**Output**: Ranked pattern matches with Bayesian priors
**Context keys**: [1.4]

**Archetype library**:
```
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
UNKNOWN                - incident doesn't match any known pattern; novel failure mode
```

**Note (v1.2)**: v1.2: custom_archetypes field for org-specific patterns. Organizations
can extend the archetype library with patterns specific to their systems.

**DOD**:
- >= 1 match (unless truly novel -> `UNKNOWN` archetype with `novel: true`)
- Each match: supporting IS evidence_ids + contradicting IS NOT evidence_ids
- Prior probabilities assigned, sum <= 1.0
- Sorted by prior descending
- Hypotheses span >= 2 archetypes IF top prior < 0.8; if top prior >= 0.8, single archetype is acceptable (anti-tunnel-vision with pragmatism)

---

#### Step 1.5d — Classify Severity

> **Framework**: PagerDuty severity levels

**Cognitive task**: How bad is this? P1-P4.

**Input**: IS/IS NOT matrix (from 1.4), specifically SCOPE and WHAT dimensions
**Output**: Severity classification with justification
**Context keys**: [1.4]

**Severity definitions**:
```
P1 - Complete outage or data loss. Multiple services. User-facing.
P2 - Severe degradation. One service significantly impacted. User-visible.
P3 - Partial degradation. Functional but impaired. Minor user impact.
P4 - Minor issue. No user-visible impact. Monitoring/operational concern.
```

**DOD**:
- Severity is P1/P2/P3/P4
- Justification cites SCOPE and WHAT evidence_ids
- Blast radius classified: single_endpoint / single_service / multiple_services / platform

---

**PARALLEL GROUP 2**: Steps 1.5b, 1.5c, 1.5d run simultaneously.
All depend only on 1.4. None depend on each other.

---

### Step 1.5e — Decision Gate

> **THIS IS CODE, NOT LLM.** Deterministic routing based on 1.5b-d outputs.

**Type**: CODE (deterministic)

**Cognitive task**: Route the chain based on domain classification and
pattern match confidence.

**Input**: Steps 1.5b + 1.5c + 1.5d (join)
**Output**: Routing decision + working_diagnosis if fast path

**Decision logic**:
```
IF domain = SIMPLE AND top_pattern.prior >= 0.8:
  -> FAST PATH
  -> Convert top archetype match + IS/IS NOT evidence into a specific
     working diagnosis STATEMENT (not just the archetype name).
     Example: archetype DEPLOY_REGRESSION + IS/IS NOT evidence ->
       "Deploy abc123 introduced a regression causing 500 errors
        on /api/checkout endpoint in us-east-1"
  -> skip Phase 2 entirely
  -> proceed to Phase 3 with working_diagnosis set

IF domain = CHAOTIC:
  -> set flag: CHAOTIC_UNCERTAINTY = true
  -> set flag: HUMAN_ESCALATION_RECOMMENDED = true
  -> continue to Phase 2 (need all the analysis we can get)

OTHERWISE:
  -> STANDARD PATH
  -> proceed to Phase 2
```

**Dependencies**: Waits for ALL 1.5b-d (join)
**Parallelizable**: No (decision gate)

**Time estimation** (emitted here, displayed to user by chain runner):
```
FAST PATH (SIMPLE):     ~2-3 min remaining
STANDARD (COMPLICATED): ~6-8 min remaining
DEEP (COMPLEX):         ~10-12 min remaining
EXPLORATORY (CHAOTIC):  ~8-10 min remaining
```

**DOD**:
- Route selected: FAST_PATH / STANDARD_PATH / CHAOTIC_PATH
- If FAST_PATH: working_diagnosis populated as specific statement derived from top archetype + IS/IS NOT evidence (not just archetype name)
- If CHAOTIC: escalation flag set
- Time estimate calculated and emitted
- Decision logged for audit trail

---

## PHASE 1 SUMMARY

```
13 micro-steps:
  1 entry point (1.1)
  6 parallel gather (1.2a-f)
  1 code merge (1.3)
  1 consolidated IS/IS NOT (1.4) — replaces 6 parallel + 1 merge from v1.1
  3 parallel classification (1.5b-d)
  1 code gate + time estimate (1.5e)

2 parallel groups, 2 code steps (1.3, 1.5e), 11 LLM steps (including 1.4 hybrid)
Evidence ledger populated with raw data from ~15-20 tool calls
IS/IS NOT matrix complete (7 dimensions including business impact)
Domain classified, patterns matched, severity set
Ready for Phase 2 (or fast path to Phase 3)
```

---

## PHASE 2 — COMPREHEND

> **Cognitive goal**: Understand what the signals mean.
> Multiple hypotheses. Systematic testing. Evidence-based elimination.
> **Theoretical basis**: Endsley SA Level 2 (comprehension)
> + Medical differential diagnosis + Bayesian reasoning
>
> **Skipped entirely if FAST PATH from 1.5e.**

---

### Step 2.1 — Generate Differential Diagnosis

> **Framework**: Medical differential diagnosis

**Cognitive task**: Refine pattern matches from 1.5c into specific,
testable hypotheses. Each hypothesis is a precise statement about
what is specifically wrong — not just the archetype category.

**Input**: IS/IS NOT matrix (1.4) + pattern matches (1.5c)
**Output**: 3-5 ranked hypotheses with testable predictions
**Context keys**: [1.4, 1.5c]

**DOD**:
- 3-5 hypotheses
- Each is specific enough to be wrong ("Redis connection pool exhausted
  due to connection leak in checkout service" not "something is broken")
- Each has >= 2 testable predictions (tool + expected result if true)
- Each has >= 1 falsifiable prediction (tool + expected result if false)
- Hypotheses span >= 2 archetypes IF top prior < 0.8; single archetype acceptable if top prior >= 0.8 (aligned with 1.5c DOD)
- Probabilities sum to <= 1.0

**Dependencies**: Step 1.5e (standard or chaotic path)
**Parallelizable**: No (must complete before testing)

---

### Steps 2.2a-d — Test Hypotheses (PARALLEL GROUP 3)

> **Framework**: Medical diagnostic testing
>
> Each hypothesis tested independently. Like ordering labs.
> Results update Bayesian probabilities.

#### Step 2.2a — Test Hypothesis H1

**Cognitive task**: Run the specific investigations that would confirm
or refute H1. Record what tools returned and whether it supports,
contradicts, or is neutral.

**Input**: H1 from 2.1 (predictions + required tools)
**Output**: Evidence verdict + updated probability
**Context keys**: [2.1 (H1 only)]
**Tools needed**: Whatever H1.requires_investigation specified

**DOD**:
- >= 1 tool called with specific parameters
- Result recorded as evidence_id in ledger
- Verdict: supports / contradicts / neutral — with reasoning
- Probability updated: up if supports, down if contradicts, same if neutral
- Unexpected findings flagged separately (may spawn new hypothesis)

#### Steps 2.2b, 2.2c, 2.2d — Same structure for H2, H3, H4/H5

**PARALLEL GROUP 3**: All 2.2x run simultaneously.
Each tests a different hypothesis with different tools. Independent.

---

### Step 2.3 — Eliminate Hypotheses + Decision Gate

> **Framework**: Medical differential elimination + Bayesian posterior

**Cognitive task**: With all evidence in, which hypotheses survive?
Eliminate contradicted ones. Rank survivors. Declare working diagnosis.

**Input**: All 2.2x outputs (join) + degradation_factor from 1.3
**Output**: Eliminated hypotheses, surviving hypotheses, working diagnosis, confidence
**Context keys**: [2.1, 2.2a, 2.2b, 2.2c, 2.2d, 1.3 (degradation_factor only)]

**Confidence calculation**:
```
raw_confidence = posterior probability of top hypothesis
capped_confidence = min(raw_confidence, confidence_cap from 1.3)
```

**DOD**:
- Every hypothesis from 2.1 categorized: eliminated / surviving
- Every elimination cites specific contradicting evidence_ids
- Survivors ranked by posterior probability
- Working diagnosis = top survivor, stated as 1 sentence
- Confidence level: HIGH >= 0.8, MEDIUM >= 0.5, LOW >= 0.3, INSUFFICIENT < 0.3
- Confidence capped by degradation_factor
- Identify signals that were coincidental (red herrings) and document why they were discarded. Red herrings must have evidence explaining why they are not causal.

**Decision gate**:
```
IF confidence >= 0.8 AND single survivor:
  -> High confidence. Phase 3 is confirmatory.

IF confidence < 0.5 OR unexpected findings in 2.2x:
  -> IF unexpected findings suggest new hypothesis AND loop_count < 2:
    -> Generate new hypothesis -> test it (one more 2.2x) -> re-evaluate
    -> loop_count += 1
  -> ELSE:
    -> Proceed with best available. Flag uncertainty.

IF all eliminated:
  -> Novel incident. Flag HUMAN_ESCALATION_RECOMMENDED.
  -> working_diagnosis = "undetermined -- contributing factors analysis below"
  -> Continue to Phase 3 (contributing factors still valuable)

MAX LOOP ITERATIONS: 1 (total 2 passes through 2.2-2.3, then forced proceed)
```

**Dependencies**: Waits for ALL 2.2x (join)
**Parallelizable**: No (join + gate)

---

### Step 2.4 — Build Fault Tree

> **Framework**: NASA Fault Tree Analysis

**Cognitive task**: Decompose working diagnosis into contributing causes
using AND/OR logic. This shows how multiple factors COMBINE — it's a
tree, not a single causal chain.

**Input**: Working diagnosis (2.3) + IS/IS NOT matrix (1.4)
**Output**: Fault tree with AND/OR gates, each leaf citing evidence
**Context keys**: [2.3, 1.4]

**Gate types**:
```
AND gate: ALL children must be true for parent to occur
  Example: "timeout" AND "no retry" AND "circuit breaker disabled"

OR gate: ANY child sufficient for parent to occur
  Example: "deploy regression" OR "config change" OR "dependency failure"

LEAF: individual cause
  Status: CONFIRMED (evidence_id) / SUSPECTED (no evidence) / RULED_OUT (evidence_id)
```

**DOD**:
- Top event = the incident
- >= 2 levels of decomposition
- Every CONFIRMED leaf has evidence_id
- Every RULED_OUT leaf has evidence_id
- AND gates have >= 2 children
- OR gates have >= 2 children
- No orphans, no cycles
- >= 1 CONFIRMED leaf (otherwise no evidence basis)

**Dependencies**: Step 2.3
**Parallelizable**: No

---

## PHASE 3 — DIAGNOSE

> **Cognitive goal**: Deep analysis. Contributing factors across all
> categories. Barrier analysis. Depth investigation. Adversarial challenge.
> **Theoretical basis**: Endsley SA Level 3 (projection)
> + Cook (contributing factors) + Reason (Swiss Cheese)
> + Dekker (drift) + Toyota (5 Whys) + Apollo (evidence-gated)

---

### Steps 3.1a-f — Contributing Factors by Category (PARALLEL GROUP 4)

> **Framework**: Cook Principle 7 + Ishikawa 6M (adapted for software)
>
> Most investigators only look at the obvious category (usually CODE).
> We look at ALL six. In parallel. This is what makes the chain
> more thorough than a human under time pressure.

#### Step 3.1a — Contributing Factors: INFRASTRUCTURE

**Cognitive task**: Did infrastructure play a role?
Capacity, hardware, cloud, network, resources, scaling limits.

**Input**: Signal summary (1.3) + working diagnosis (2.3 or 1.5c if fast path) + fault tree (2.4)
**Output**: Infrastructure factors with evidence_ids, classified DIRECT/ENABLING, POINT/SYSTEMIC
**Context keys**: [1.3, 2.3 or 1.5e_diagnosis, 2.4 or null on FAST PATH]

**DOD**:
- >= 1 factor OR explicit "no infrastructure factors found" with reasoning
- Each factor: evidence_id, DIRECT/ENABLING, POINT/SYSTEMIC
- If SYSTEMIC: specific indicators of ongoing risk

#### Step 3.1b — Contributing Factors: PROCESS

**Cognitive task**: Did process play a role?
Deploy process, review process, testing gaps, change management, rollback procedures.

**Context keys**: [1.3, 2.3 or 1.5e_diagnosis, 2.4 or null on FAST PATH]
**DOD**: Same structure as 3.1a

#### Step 3.1c — Contributing Factors: CODE

**Cognitive task**: Did code play a role?
Bugs, regressions, logic errors, missing error handling, race conditions.

**Context keys**: [1.3, 2.3 or 1.5e_diagnosis, 2.4 or null on FAST PATH]
**DOD**: Same structure as 3.1a

#### Step 3.1d — Contributing Factors: DATA

**Cognitive task**: Did data play a role?
Corrupt data, schema issues, migration failures, missing validation, stale cache.

**Context keys**: [1.3, 2.3 or 1.5e_diagnosis, 2.4 or null on FAST PATH]
**DOD**: Same structure as 3.1a

#### Step 3.1e — Contributing Factors: MONITORING

**Cognitive task**: Did monitoring gaps play a role?
Missing alerts, wrong thresholds, alert fatigue, blind spots, delayed detection.

**Context keys**: [1.3, 2.3 or 1.5e_diagnosis, 2.4 or null on FAST PATH]
**DOD**: Same structure as 3.1a

#### Step 3.1f — Contributing Factors: EXTERNAL

**Cognitive task**: Did external factors play a role?
Third-party outage, traffic spike, attack, certificate expiry, DNS, weather, region issue.

**Context keys**: [1.3, 2.3 or 1.5e_diagnosis, 2.4 or null on FAST PATH]
**DOD**: Same structure as 3.1a

**PARALLEL GROUP 4**: All 3.1a-f run simultaneously.
Each analyzes through a different category lens. Independent.
This is where the chain is MORE THOROUGH than a human — a human
under time pressure checks 1-2 categories. The chain checks all 6.

**Note**: The fault tree (2.4) is included in context because it shows HOW factors
combine, which directs WHERE to look in each category.

---

### Step 3.2a — Synthesize Contributing Factors

> **Framework**: Cook — synthesize across categories

**Cognitive task**: Merge all 3.1x findings. Rank by significance.
Identify PRIMARY factor vs ENABLING factors.
Assess systemic breadth (how many categories involved).

**Input**: All 3.1a-f outputs (join)
**Output**: Ranked contributing factors, primary identified, systemic breadth
**Context keys**: [3.1a, 3.1b, 3.1c, 3.1d, 3.1e, 3.1f]

**DOD**:
- >= 2 contributing factors across >= 2 categories
- PRIMARY factor identified (most significant)
- ENABLING factors listed
- Identify factors that span >= 2 categories (cross-category factors)
- Systemic breadth: count of categories with factors found
  (1 = narrow, 3+ = systemic issue)
- Every factor has evidence_ids

**Dependencies**: Waits for ALL 3.1x (join)
**Parallelizable**: No (join)

---

### Step 3.2b — Barrier Analysis (Swiss Cheese)

> **Framework**: Reason — Swiss Cheese Model

**Cognitive task**: Map every barrier that should have prevented this.
Which existed and held? Which existed and failed? Which are missing entirely?

**Input**: Contributing factors (3.2a) + signal summary (1.3)
**Output**: Barrier assessment + Swiss Cheese narrative
**Context keys**: [3.2a, 1.3]

**Barrier types to assess**:
```
CODE_REVIEW         - Did PR review catch the issue?
AUTOMATED_TESTS     - Did tests cover this failure mode?
STAGING_VALIDATION  - Was it tested in staging first?
CANARY_DEPLOY       - Was there canary/progressive rollout?
MONITORING          - Did monitors detect before users?
ALERTING            - Did alerts fire promptly?
CIRCUIT_BREAKER     - Did circuit breakers limit blast radius?
RATE_LIMITING       - Did rate limiting prevent overload?
ROLLBACK_CAPABILITY - Could the change be quickly reverted?
RUNBOOK             - Did a runbook exist for this scenario?
ON_CALL_RESPONSE    - Was on-call notified and responded?
INPUT_VALIDATION    - Did input validation catch bad data?
DEPENDENCY_TIMEOUT  - Were dependency timeouts properly set?
GRACEFUL_DEGRADATION - Did the system degrade gracefully?
```

**DOD**:
- >= 8 barriers assessed (out of 14). Assessed = evaluated with finding OR marked "insufficient data to assess"
- Each barrier: existed (bool | "unknown"), effective (bool | null | "unknown"), detail
- barriers_held: list (what worked)
- barriers_failed: list (existed but didn't catch it)
- barriers_missing: list (should exist but don't)
- >= 1 failed or missing (otherwise how did the incident happen?)
- Swiss Cheese narrative: 2-3 sentences explaining how holes aligned
- Evidence_ids where available

**Dependencies**: Step 3.2a
**Parallelizable**: No (needs factors to know which barriers to assess)

---

### Step 3.3 — 5 Whys Deep Dive

> **Framework**: Toyota 5 Whys + Apollo RCA (evidence-gated)
>
> Sequential by nature — each Why depends on the previous answer.
> Evidence-gated: without evidence, the chain STOPS. No speculation.

**Cognitive task**: Take the PRIMARY contributing factor from 3.2a.
Iterate "Why?" up to 5 levels. Each level requires evidence.
If evidence is not in existing data, call tools.
If still no evidence, STOP and document why.

At the deepest level reached, assess: POINT or SYSTEMIC (Dekker drift).

**Additional ENABLING factor investigation**: After completing 5 Whys on PRIMARY
factor, IF primary is POINT (one-time) AND there exists an ENABLING factor with
nature=SYSTEMIC, perform an additional 5 Whys investigation on that ENABLING factor.
This is optional but recommended — it finds the systemic issues hiding behind
obvious point failures.

**Input**: Primary factor (3.2a) + barrier analysis (3.2b) + tools for deeper investigation
**Output**: Chain of whys with evidence at each level + drift assessment
**Context keys**: [3.2a, 3.2b]
**Tools needed**: Any toolkit tool (for investigation at deeper levels)

**Note**: Barrier analysis (3.2b) is included because knowing which barriers
failed directly informs the "why" questions — e.g., "Why wasn't this caught
in staging?" is driven by knowing STAGING_VALIDATION barrier failed.

**Evidence-gating rules**:
```
Level N answer MUST have:
  - evidence_id from the ledger, OR
  - new evidence_id created from a tool call in this step, OR
  - STOP: "insufficient evidence to go deeper"

Speculation is NEVER acceptable. "Probably because..." -> invalid.
"Evidence E-3.3-001 shows connection pool at 100% utilization" -> valid.
```

**Drift assessment (at deepest level)**:
```
POINT:    One-time mistake. Won't recur if fixed.
          Indicators: recent change, unusual circumstances, first occurrence.

SYSTEMIC: Was going to happen eventually. The system drifted here gradually.
          Indicators: similar near-misses before, technical debt acknowledged
          but not addressed, process workarounds normalized, monitoring gaps
          known but deprioritized.
```

**DOD**:
- >= 2 levels deep (minimum useful depth)
- Every level has evidence_id (from ledger or new from tool call)
- If stopped before 5: `stopped_because` documented
- Drift assessment: POINT or SYSTEMIC with rationale
- If SYSTEMIC: specific drift indicators listed with evidence_ids
- If primary=POINT and ENABLING factor is SYSTEMIC: additional 5 Whys on ENABLING factor included (or documented why skipped)

**Dependencies**: Step 3.2a (needs primary factor) + 3.2b (context)
**Parallelizable**: No (sequential by nature)

---

### Step 3.4 — Adversarial Challenge

> **Frameworks**: OODA Orient + Medical second opinion + cognitive bias literature
>
> This step exists to DESTROY the diagnosis. If it survives, it's solid.
> If it doesn't, the chain is honest about the weakness.

**Cognitive task**: Switch to skeptic role. Find everything wrong with
the diagnosis. Four independent sub-challenges:

**3.4.1 — Seek contradictions**
What evidence contradicts the working diagnosis?
What data doesn't fit? What would a skeptic point at?

**3.4.2 — Generate alternatives**
What other explanations haven't been explored?
What if the working diagnosis is wrong?

**3.4.3 — Expose assumptions**
What assumptions did the analysis make?
For each: what happens if the assumption is wrong?

**3.4.4 — Check cognitive biases**
- Anchoring: did we fixate on the first hypothesis?
- Confirmation bias: did we only look for supporting evidence?
- Availability bias: did we blame the most recent/most visible change?
- Hindsight bias: does this only look obvious knowing the outcome?
- Narrative fallacy: did we construct a too-neat story from noisy data?

**Input**: ALL Phase 2 + Phase 3 outputs
**Output**: Challenges, alternatives, assumptions, biases, verdict, adjusted confidence
**Context keys**: [2.3, 2.4, 3.2a, 3.2b, 3.3]

**Confidence adjustment rules**:
```
adjusted_confidence <= diagnosis_confidence (can NEVER go up from challenge)
If major contradiction found: confidence -= 0.2
If plausible alternative not explored: confidence -= 0.1
If critical assumption identified: confidence -= 0.1
If cognitive bias detected: confidence -= 0.05 per bias
Final confidence still capped by degradation_factor from 1.3
```

**DOD**:
- >= 1 contradiction attempted (even if none found)
- >= 1 alternative considered
- >= 2 assumptions listed
- >= 3 biases checked
- adjusted_confidence <= previous confidence (NEVER up)
- Verdict: HOLDS / WEAKENED / REJECTED
- If REJECTED: recommendation = ESCALATE_TO_HUMAN or INVESTIGATE_MORE
- If WEAKENED: specific weaknesses documented

**Decision gate**:
```
HOLDS    -> proceed to Phase 4
WEAKENED -> proceed to Phase 4, flag LOW_CONFIDENCE
REJECTED -> set HUMAN_ESCALATION_RECOMMENDED, proceed to Phase 4 with caveats
```

**Dependencies**: Step 3.3
**Parallelizable**: No (needs complete picture)

**Design note (v1.1)**: Considered parallelizing the 4 sub-challenges but
decided against it. Sequential allows each sub-challenge to build on
insights from the previous one (e.g., finding an alternative may reveal
a hidden assumption). Quality > speed here.

---

### Step 3.5 — Compile Diagnosis Summary Package

> **THIS IS CODE, NOT LLM.** Mechanical compilation + size control.
>
> Added in v1.2 to prevent context window overflow in Phase 4.

**Type**: CODE (deterministic)

**Cognitive task**: Merge outputs from diagnosis and analysis steps into a
single compiled package. Apply size limits. Summarize verbose outputs.
Phase 4 steps receive this package instead of raw outputs from multiple steps.

**Input**: Steps 2.3, 2.4, 3.2a, 3.2b, 3.3, 3.4
**Output**: Compiled diagnosis summary package with sub-sections

**Compilation rules**:
```
SECTIONS:
  working_diagnosis:       from 2.3 (diagnosis statement + confidence)
  fault_tree:              from 2.4 (tree structure, max 5KB)
  contributing_factors:    from 3.2a (ranked factors + primary/enabling)
  barrier_analysis:        from 3.2b (barriers held/failed/missing + narrative)
  depth_analysis:          from 3.3 (5 Whys chain + drift assessment)
  adversarial_verdict:     from 3.4 (verdict + adjusted confidence + key findings)

SIZE LIMITS:
  Max 5KB per section for prose/analysis content
  Evidence_ids and structured data (factor lists, barrier assessments)
    don't count toward the limit — they are never summarized or removed
  If prose exceeds 5KB: summarize while preserving all evidence_ids
  Total package target: < 30KB (prose + structured data)

PRESERVED:
  All evidence_ids (never removed in summarization)
  All confidence scores
  All factor classifications (DIRECT/ENABLING, POINT/SYSTEMIC)
  Verdict and flags
```

**DOD**:
- All 6 sections present (or marked as skipped if step was skipped, e.g., 2.3/2.4 on FAST PATH)
- Each section within 5KB limit
- All evidence_ids preserved
- Package is self-contained (Phase 4 steps need no other context beyond this + Phase 1 outputs)

**Dependencies**: Step 3.4 (waits for all Phase 3 analysis to complete)
**Parallelizable**: No (final Phase 3 compilation)

---

## PHASE 4 — COMMUNICATE

> **Cognitive goal**: Tell the story. Document for learning.
> **Theoretical basis**: Etsy/Allspaw (narrative, learning-oriented)
> + Jeli (annotated story) + NTSB (evidence-backed report)

---

### PARALLEL GROUP 5: Steps 4.1, 4.2, 4.4a, 4.4b

> These four outputs all derive from the diagnosis summary package.
> None depend on each other. All can run simultaneously.
> This is a key parallelization improvement from v1.0.

#### Step 4.1 — Narrative Timeline

> **Framework**: Etsy Debriefing Guide + Jeli + NTSB event reconstruction

**Cognitive task**: Build the story chronologically. Not a list — a NARRATIVE.
The reader should understand what happened, why it happened, and why
decisions made sense at the time (Dekker's local rationality).

**Input**: Diagnosis summary package + IS/IS NOT matrix
**Output**: Title, summary, chronological timeline with sources, prose narrative
**Context keys**: [3.5, 1.4]

**DOD**:
- Timeline has >= 3 events sorted chronologically
- Every event cites evidence_ids
- Prose narrative is 2-4 paragraphs
- Zero blame language
- CHECKER: grep for "failed to|should have|neglected|did not bother" -> WARN
- Reads as a story a human would want to read, not a log dump
- Must include "what went well" — at least 1 thing that worked, prevented worse damage, or was handled effectively
- Reference: Cook Principle 17 — People continuously create safety

---

#### Step 4.2 — Diagnosis Report

> **Framework**: Structured deliverable

**Cognitive task**: Compile the definitive structured diagnosis report.
All analysis distilled into a reviewable document.

**Input**: Diagnosis summary package + IS/IS NOT matrix + classification outputs
**Output**: Complete structured report
**Context keys**: [3.5, 1.4, 1.5b, 1.5d]

**DOD**:
- Contains: IS/IS NOT summary, working diagnosis, confidence level,
  contributing factors, barriers analysis, depth analysis,
  what we know, what we don't know, assumptions
- Must include "what_went_well" section with >= 1 entry citing evidence
- Reference: Cook Principle 17 — People continuously create safety
- Must scan for non-obvious findings using insight detection rules (see Output Experience Design)
- Each detected insight flagged as NON-OBVIOUS with action recommendation
- Insight types checked: DRIFTED_THRESHOLD, ORPHANED_MONITOR, MISSING_BARRIER, COVERAGE_GAP, SILENT_FAILURE, CORRELATION_WITHOUT_CAUSATION
- Marked "DRAFT — AI GENERATED, REQUIRES HUMAN REVIEW"
- Confidence maps correctly: HIGH/MEDIUM/LOW/INSUFFICIENT
- "what we don't know" is non-empty
- "assumptions" is non-empty
- If degradation_factor > 0: "confidence limited by: [gaps]" noted

---

#### Step 4.4a — Action Items

> **Framework**: CAST Phase 5

**Cognitive task**: What needs to be fixed?
Each item linked to a contributing factor or failed barrier.

**Input**: Diagnosis summary package
**Output**: Ranked action items
**Context keys**: [3.5]

**DOD**:
- >= 3 action items
- Each links to a contributing factor_id or barrier
- Each: title, priority (P1-P3), category, rationale
- Categories: CODE_FIX, ADD_MONITOR, TUNE_MONITOR, ADD_TEST,
  PROCESS_CHANGE, RUNBOOK, ARCHITECTURE, TRAINING
- >= 1 monitoring-related item (always improve observability)
- No vague items (CHECKER: title length >= 15 chars)
- If 3.3 drift = SYSTEMIC: >= 1 item addressing the systemic issue

---

#### Step 4.4b — Monitoring Improvements

> **Framework**: Swiss Cheese barrier strengthening

**Cognitive task**: What monitoring should be added or tuned?

**Input**: Diagnosis summary package + monitor evidence
**Output**: Monitors to add + monitors to tune
**Context keys**: [3.5, 1.2e]

**Note**: This is an exception to the "Phase 4 only receives 3.5" principle.
Step 4.4b needs raw monitor evidence from 1.2e to reference specific monitor_ids
for tuning recommendations. The diagnosis summary (3.5) doesn't contain raw
monitor inventories — only the analysis of what was missing.

**DOD**:
- >= 1 recommendation
- Add: name, query hint (Datadog query syntax), rationale
- Tune: monitor evidence_id (from ledger), current issue, suggested change
- Tune references must match real monitors in evidence ledger
- Each has rationale explaining how it would have caught this incident earlier

---

**PARALLEL GROUP 5**: Steps 4.1, 4.2, 4.4a, 4.4b run simultaneously.
All derive from diagnosis summary package (3.5). None depend on each other.
v1.0 had these sequential — parallelizing saves ~4 step durations.

**Dependency clarification (v1.2)**: Steps 4.3a and 4.3b depend specifically
on step 4.1 completing, NOT on the full join of GROUP 5. They can start as
soon as 4.1 is done, even if 4.2/4.4a/4.4b are still running.

---

### PARALLEL GROUP 6: Steps 4.3a, 4.3b

> Communication drafts that need only the narrative (4.1).
> Can run in parallel with each other, but must wait for 4.1.

#### Step 4.3a — Internal Communication

**Cognitive task**: Draft Slack/Teams update for engineering.

**Input**: Severity (1.5d) + narrative (4.1)
**Output**: Summary (< 280 chars) + details + next update ETA
**Context keys**: [1.5d, 4.1]

**Condition**: Only generated if trigger.status = "ongoing"

**DOD**:
- Summary <= 280 chars
- Zero speculative language
- CHECKER: grep for "might|maybe|possibly|could be|we think" -> FAIL
- Factual, calm tone

---

#### Step 4.3b — External Communication

**Cognitive task**: Draft status page update (only if P1/P2).

**Input**: Severity (1.5d) + narrative (4.1)
**Output**: Title, body, status
**Context keys**: [1.5d, 4.1]

**Condition**: Only generated if severity P1 or P2 AND trigger.status = "ongoing"

**DOD**:
- Customer-appropriate language (no internal jargon)
- Zero speculative language
- Status: investigating / identified / monitoring

**PARALLEL GROUP 6**: 4.3a || 4.3b. Both need 4.1. Neither needs the other.

---

### Step 4.3c — Postmortem Draft

> **Framework**: Google SRE postmortem format

**Cognitive task**: Draft full postmortem document.

**Input**: Narrative (4.1) + report (4.2) + action items (4.4a) + monitoring recs (4.4b)
**Output**: Complete postmortem document
**Context keys**: [4.1, 4.2, 4.4a, 4.4b]

**DOD**:
- Follows standard format: summary, impact, timeline, contributing factors, action items
- All claims cite evidence_ids
- Marked "DRAFT — AI GENERATED"
- Action items included from 4.4a
- Monitoring recommendations included from 4.4b
- Lessons learned section present

**Dependencies**: 4.1 + 4.2 + 4.4a + 4.4b (cannot be parallelized with group 5)
**Parallelizable**: No (depends on group 5 outputs)

---

### Step 4.5a — Audience Layer Generation

> **Framework**: Product-obsessed output — same analysis, different audiences.

**Cognitive task**: Generate executive and business summary layers from
the technical outputs. The technical layer already exists in 4.1 + 4.2.
This step creates the other two audience views.

**Input**: Narrative (4.1) + report (4.2) + action items (4.4a) + IS/IS NOT (1.4)
**Output**: Executive summary (3 sentences) + business impact summary
**Context keys**: [4.1, 4.2, 4.4a, 1.4]

**Executive layer rules**:
- Max 3 sentences
- Must include: what happened, business impact ($ or user count), current status
- Zero jargon — a non-technical executive must understand it
- Example: "Checkout errors for 47 min due to deploy regression.
  ~16,000 failed transactions, est. $15K revenue impact.
  Resolved via rollback. 3 preventive actions identified."

**Business layer rules**:
- Impact in business metrics (transactions, users, revenue)
- SLO/SLA implications
- Support ticket forecast
- Customer communication summary
- Prevention effort estimate (sprints)

**DOD**:
- Executive summary <= 3 sentences
- Executive summary includes quantified impact
- Business summary includes SLO implications
- Zero technical jargon in either layer
- CHECKER: grep for technical terms (pod, container, trace_id, p99) → FAIL

**Dependencies**: 4.1 + 4.2 + 4.4a (can start once these complete from GROUP 5)
**Parallelizable**: No (needs GROUP 5 outputs)

---

### Step 4.5b — Final Assembly + Validation

> **THIS IS CODE, NOT LLM.** Mechanical assembly + validation.

**Type**: CODE (deterministic)

**Cognitive task**: Assemble all Phase 4 outputs into final package.
Cross-reference check. Validate evidence_id integrity. Apply hugr_theme.

**Input**: All Phase 4 outputs including 4.5a (join)
**Output**: Complete incident diagnosis package with all audience layers

**Validations**:
```
- All evidence_ids cited in outputs exist in the ledger
- Action items reference real contributing factors by id
- Monitor tune recommendations reference real monitor evidence_ids
- Confidence is consistent across all outputs
- No orphaned references
- All required sections present (technical + executive + business layers)
- HuGR branding applied (header, footer, theme tokens)
- Final package marked for human review
```

**DOD**:
- All Phase 4 outputs present (including audience layers from 4.5a)
- Cross-reference validation passed
- Evidence ledger integrity verified
- All 3 audience layers present (executive, technical, business)
- HuGR header/footer applied per Brand & Theming contract
- Package marked "REQUIRES HUMAN REVIEW"
- Degradation documented: what data was missing and how it affected confidence

**Dependencies**: Waits for ALL 4.x including 4.5a (join)
**Parallelizable**: No (final join)

---

## Complete Dependency Graph

```
1.1 ───-> 1.2a ─┐
    ├──-> 1.2b  │
    ├──-> 1.2c  │
    ├──-> 1.2d  ├──-> ⊕ 1.3 ──-> 1.4 ──-> 1.5b ─┐
    ├──-> 1.2e  │                          1.5c  ├-> ⊕ 1.5e
    └──-> 1.2f ─┘                          1.5d ─┘    │
                                                       │
                                  ┌── FAST PATH ──────-> 3.1x
                                  │
                                  └── STANDARD PATH ──-> 2.1 ──-> 2.2a ─┐
                                                                  2.2b  │
                                                                  2.2c  ├-> ⊕ 2.3 ──-> 2.4
                                                                  2.2d ─┘         │
                                                                    ↑ loop (max 1) │
                                                                                   ▼
                                                                   3.1a ─┐
                                                                   3.1b  │
                                                                   3.1c  ├─-> ⊕ 3.2a -> 3.2b -> 3.3 -> 3.4 -> 3.5
                                                                   3.1d  │
                                                                   3.1e  │
                                                                   3.1f ─┘
                                                                                                           │
                                                                                                           ▼
                                                                                           4.1 ──────> 4.3a ─┐
                                                                                           4.2  ─┐     4.3b ─┤
                                                                                           4.4a  ├───────────> 4.3c -> 4.5a -> 4.5b
                                                                                           4.4b ─┘

  Notes:
    - 4.3a and 4.3b depend ONLY on 4.1, not on the full GROUP 5 join
    - 4.3c depends on 4.1 + 4.2 + 4.4a + 4.4b
    - 4.5a (audience layers) depends on 4.1 + 4.2 + 4.4a
    - 4.5b (final assembly) depends on ALL prior Phase 4 steps
```

---

## Parallelization Summary

```
Sequential steps:        16 (critical path)
Parallel groups:          6
Steps in parallel:       25
Total steps:             41 (36 LLM + 5 CODE)

GROUP 1 (Phase 1): 1.2a ‖ 1.2b ‖ 1.2c ‖ 1.2d ‖ 1.2e ‖ 1.2f     (6 parallel)
GROUP 2 (Phase 1): 1.5b ‖ 1.5c ‖ 1.5d                            (3 parallel)
GROUP 3 (Phase 2): 2.2a ‖ 2.2b ‖ 2.2c ‖ 2.2d                     (4 parallel)
GROUP 4 (Phase 3): 3.1a ‖ 3.1b ‖ 3.1c ‖ 3.1d ‖ 3.1e ‖ 3.1f     (6 parallel)
GROUP 5 (Phase 4): 4.1  ‖ 4.2  ‖ 4.4a ‖ 4.4b                     (4 parallel)
GROUP 6 (Phase 4): 4.3a ‖ 4.3b                                    (2 parallel)

Effective critical path: ~19 steps
Theoretical speedup vs sequential: ~2.2x

Step counts:
  Phase 1: 13 (11 LLM + 2 CODE)
  Phase 2: 7 (7 LLM)
  Phase 3: 11 (10 LLM + 1 CODE)
  Phase 4: 10 (8 LLM + 2 CODE)
  Total: 41 (36 LLM + 5 CODE)
  CODE steps: 1.3, 1.5e, 3.5, 4.5b (pure code) + 1.4 is hybrid LLM+tools
  LLM steps with tool access: 1.1, 1.2a-f, 1.4, 2.2a-d, 3.3 (13 of 36)
```

---

## Decision Gates Summary

```
GATE 1 (step 1.5e, after Phase 1):
  SIMPLE + prior >= 0.8 -> FAST PATH (skip Phase 2)
    working_diagnosis = specific statement from top archetype + IS/IS NOT evidence
  CHAOTIC -> flag human + continue all phases
  OTHERWISE -> standard path through Phase 2

GATE 2 (step 2.3, after hypothesis testing):
  HIGH confidence + single survivor -> confirmatory Phase 3
  LOW confidence + unexpected findings -> loop back (max 1 time)
  All eliminated -> novel incident, flag, continue with undetermined
  Max loop iterations: 1 (2 total passes, then forced proceed)

GATE 3 (step 3.4, after adversarial challenge):
  HOLDS -> Phase 4
  WEAKENED -> Phase 4 with LOW_CONFIDENCE flag
  REJECTED -> Phase 4 with HUMAN_ESCALATION_RECOMMENDED
```

---

## Failure Handling

```
TOOL FAILURE:
  Tool call fails -> step marks output as degraded
  -> evidence_id NOT created (no fake data)
  -> downstream steps receive degraded flag
  -> degradation_factor increases in step 1.3
  -> confidence_cap reduces proportionally
  -> final report: "confidence limited by: [tool] unavailable"

STEP FAILURE (LLM output fails DOD):
  -> retry once with DOD failure feedback
  -> if retry fails -> mark step "failed"
  -> downstream steps receive null for this step's output
  -> chain CONTINUES with what it has
  -> final report: "step [X] failed, analysis incomplete in [area]"

TIMEOUT:
  -> treat as step failure -> same handling

LOOP GUARD:
  -> Phase 2 loop: max 1 iteration (prevent infinite loops)
  -> After max: forced proceed with best available

PRINCIPLE: A degraded diagnosis with documented gaps is always better
than no diagnosis. The chain never stops. It degrades gracefully
and tells you exactly what's missing and why.
```

---

## Quality Metrics (for future calibration)

Once running, track:
- **Accuracy**: working diagnosis matched human-confirmed cause?
- **Completeness**: humans found factors the chain missed?
- **Hallucination rate**: CHECKER caught false evidence_ids?
- **Speed**: trigger to final output duration
- **Depth**: average 5 Whys levels before evidence exhaustion
- **Parallelization efficiency**: actual vs theoretical speedup
- **Fast path rate**: % incidents taking SIMPLE fast path
- **Fast path accuracy**: were fast path diagnoses correct?
- **Human override rate**: % diagnoses changed by human review
- **Degradation rate**: % runs with >= 1 degraded source
- **Loop rate**: % runs that triggered Phase 2 loop
- **Adversarial kill rate**: % diagnoses WEAKENED or REJECTED by step 3.4

---

## Output Experience Design

> **Principle**: The analysis pipeline is invisible. The user sees only the OUTPUT.
> A perfect pipeline with ugly output = mediocre product.
> A good pipeline with jaw-dropping output = product people love.
>
> The output must be designed with the same obsession as the pipeline.

---

### Audience Layers

The same diagnosis renders differently for different audiences.
Every run produces ALL three layers automatically.

```
EXECUTIVE LAYER (for CTO, VP Eng, incident commander)
  - 3 sentences maximum
  - Business impact in dollars/users/transactions
  - Current status and next steps
  - Example:
    "Checkout errors for 47 min due to deploy regression.
     ~16,000 failed transactions, est. $15K revenue impact.
     Resolved via rollback. 3 preventive actions identified."

TECHNICAL LAYER (for SRE, on-call, investigating engineer)
  - Full analysis: IS/IS NOT, differential, fault tree,
    contributing factors, barriers, 5 Whys, adversarial
  - Every claim linked to evidence
  - Actionable — what to do next is clear

BUSINESS LAYER (for PM, stakeholders, customer success)
  - Impact quantified in business terms
  - Customer-facing timeline
  - SLA/SLO implications
  - Support ticket prediction
  - Example:
    "Impact: 16K failed checkout transactions over 47 min.
     Affected: 12% of active users during window.
     SLO: error budget consumed 3.2 days of remaining 14.
     Customer comms: status page updated, ~40 support tickets expected.
     Prevention: 3 items, ~2 sprint effort."
```

**DOD for audience layers**:
- Executive: <= 3 sentences, includes $ or user count, zero jargon
- Technical: complete analysis, every claim has evidence_id
- Business: impact in business metrics, SLO implications, support forecast

---

### Visual Rendering Specifications

The output is NOT a wall of markdown. It is a structured document
with visual hierarchy designed for scannability.

#### IS/IS NOT Matrix (the signature visual)

```
┌─────────────────┬────────────────────────────────────┬────────────────────────────────────┐
│ Dimension       │ ✓ IS                               │ ✗ IS NOT                           │
├─────────────────┼────────────────────────────────────┼────────────────────────────────────┤
│ WHAT            │ 500 errors on /api/checkout         │ NOT /search, /catalog, /profile    │
│ WHERE           │ us-east-1 prod                      │ NOT staging, NOT eu-west-1         │
│ WHEN            │ Since 14:23 UTC, continuous         │ NOT before 14:20                   │
│ SCOPE           │ 23% of checkout requests            │ 77% succeeding normally            │
│ PATTERN         │ Stable since onset                  │ NOT growing, NOT intermittent      │
│ CHANGE          │ Deploy abc123 at 14:18              │ No config or infra changes         │
│ BUSINESS IMPACT │ ~340 failed orders/min, SLO burning │ Search/browse unaffected           │
└─────────────────┴────────────────────────────────────┴────────────────────────────────────┘
```

This matrix IS the jaw-drop. The user reads it in 10 seconds and
understands the entire scope. No other tool produces this.

**Rendering rules**:
- Table format with clear headers
- IS column: `hugr_theme.success_color` highlighted
- IS NOT column: `hugr_theme.text_secondary` dimmed (equally important — shows what's healthy)
- Each cell: max 1 sentence
- Evidence links inline (clickable to Datadog)
- All colors via `hugr_theme` tokens — see Brand & Theming section

---

#### Confidence Explanation (human-readable, not a number)

Never show just "Confidence: 0.73". Always show WHY:

```
CONFIDENCE: MEDIUM (73%)

  Supporting evidence (↑):                                  (theme.success_color)
    ✓ 3 metric anomalies match diagnosis          [E-1.2a-003, E-1.2a-007, E-1.2a-012]
    ✓ Deploy timing correlates with onset          [E-1.2d-001]
    ✓ Error type matches known regression pattern  [E-1.2b-004]

  Limiting factors (↓):                                     (theme.error_color)
    ✗ Trace data unavailable (tool timeout)        [-0.15 confidence cap]
    ⚠ 1 unexplained signal in unrelated service   [-0.05 alternative not explored]

  To reach HIGH confidence:
    → Need trace data to confirm bottleneck location
    → Need to rule out the unrelated service signal

  Degradation note:
    1 of 6 data sources degraded (traces). Confidence capped at 0.85.
```

**Rendering rules**:
- Visual confidence bar (filled to %)
- Green checkmarks for supporting evidence
- Red X for limiting factors
- Each item links to evidence_ids
- "To reach HIGH" section: tells the user exactly what's missing
- Always present, never skipped

---

#### Fault Tree (visual, not just data)

```
                    ┌──────────────────────────┐
                    │   CHECKOUT 500 ERRORS     │
                    │   (top event)             │
                    └─────────┬────────────────┘
                              │ AND
                    ┌─────────┴────────────┐
                    │                      │
          ┌─────────┴──────┐    ┌─────────┴──────────┐
          │ Redis timeout  │    │ No circuit breaker  │
          │ ✓ CONFIRMED    │    │ ✓ CONFIRMED         │
          │ [E-1.2c-004]   │    │ [E-3.2b-007]        │
          └─────────┬──────┘    └────────────────────┘
                    │ AND
          ┌─────────┴──────────┐
          │                    │
  ┌───────┴───────┐  ┌────────┴────────┐
  │ Connection    │  │ Pool size not   │
  │ pool at 100%  │  │ scaled with     │
  │ ✓ CONFIRMED   │  │ traffic growth  │
  │ [E-1.2a-003]  │  │ ⚠ SUSPECTED    │
  └───────────────┘  └─────────────────┘
```

**Rendering rules**:
- Tree flows top-down
- AND/OR gates labeled
- CONFIRMED = `hugr_theme.success_color` border + evidence link
- SUSPECTED = `hugr_theme.warning_color` border + "needs investigation"
- RULED_OUT = `hugr_theme.text_secondary` + strikethrough
- Clickable evidence links
- All colors via `hugr_theme` tokens

---

#### Timeline (visual, not a list)

```
14:18 ──●── Deploy abc123 pushed to prod           [E-1.2d-001]
         │
14:23 ──●── Error rate begins climbing               [E-1.2a-003]
         │   (5 min after deploy — correlates)
         │
14:25 ──●── Monitor "checkout-error-rate" fires      [E-1.2e-002]
         │
14:27 ──●── On-call paged, acknowledges              [E-1.2e-005]
         │
14:29 ──●── SLO error budget burn rate accelerates   [E-1.4-001]
         │
14:35 ──●── Chain triggered for diagnosis
         │
15:05 ──●── Rollback deployed                         (resolution)
```

**Rendering rules**:
- Vertical timeline with dots/line
- Each event: timestamp + description + evidence link
- Color: `hugr_theme.error_color` for problem events, `hugr_theme.success_color` for resolution, `hugr_theme.info_color` for response actions
- Time gaps visible (shows how fast/slow response was)
- All colors via `hugr_theme` tokens

---

#### Swiss Cheese Diagram (visual barrier analysis)

```
                    ╔═══════════════════════════════════════════╗
                    ║              INCIDENT REACHED USER        ║
                    ╚═══════════════════════════════════════════╝
                                        ↑
  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌──────────┐
  │Code      │  │Automated │  │ Staging  │  │ Canary   │  │Monitoring│
  │Review    │  │Tests     │  │Validation│  │ Deploy   │  │& Alerting│
  │          │  │          │  │          │  │          │  │          │
  │  ██████  │  │  ██████  │  │  ██████  │  │          │  │  ██  ██  │
  │  ██  ██  │  │  ██████  │  │  ██████  │  │  MISSING │  │  ██  ██  │
  │  ██████  │  │  █○████  │  │  ████○█  │  │          │  │  █○██○█  │
  │  ██████  │  │  ██████  │  │  ██████  │  │          │  │  ██████  │
  │          │  │          │  │          │  │          │  │          │
  │ ✓ HELD   │  │ ○ HOLE   │  │ ○ HOLE   │  │ ✗ ABSENT │  │ ○ HOLES  │
  └──────────┘  └──────────┘  └──────────┘  └──────────┘  └──────────┘
                     │              │              │            │
                     └──────────────┴──────────────┴────────────┘
                                 HOLES ALIGNED → incident reached user
```

**Rendering rules**:
- Each barrier as a "cheese slice"
- Holes visible where barrier failed
- MISSING barriers shown as empty frame
- HELD barriers solid (green tint)
- Arrow showing alignment path
- Summary text below

---

#### What Went Well (celebration, not checkbox)

```
🛡️ WHAT HELD THE LINE

  ● Circuit breakers activated on 3 downstream services
    → Prevented cascade to payment-service and inventory-service
    → Without this, P3 would have been P1

  ● SLO alerting detected the issue 4 min before first customer report
    → On-call had context before customers noticed

  ● On-call responded within 2 min of page
    → Rollback decision made within 8 min of onset

  These defenses worked as designed. The incident was contained
  BECAUSE of investments in circuit breakers and SLO monitoring.
```

**Rendering rules**:
- Shield/checkmark icons
- Each item: what worked + what it PREVENTED (counterfactual)
- Summary: connect to previous investments (validates past decisions)
- Tone: appreciative, not perfunctory

---

#### Insight Highlights (the non-obvious findings)

Not all findings are equal. Some are obvious ("deploy broke it").
Some are non-obvious and should be HIGHLIGHTED:

```
💡 NON-OBVIOUS FINDINGS

  1. DRIFTED MONITOR THRESHOLD
     Monitor checkout-error-rate (ID: 12345) has threshold at 30%.
     Current baseline error rate: 0.3%.
     The threshold was set 2 years ago when baseline was 5%.
     This monitor would not fire until errors are 100x normal.
     → Action: recalibrate all monitors against current baselines
     [E-1.2e-002, E-1.2a-001]

  2. ENABLING FACTOR: NO CANARY DEPLOY
     This service has 12 monitors but no canary/progressive deployment.
     Every deploy goes to 100% immediately.
     This is the 2nd regression in 30 days on this service.
     → Action: implement canary deploy for checkout-service
     [E-3.2b-004]
```

**Rendering rules**:
- Light bulb icon
- Labeled "NON-OBVIOUS" explicitly
- Separated from the standard analysis
- Links to evidence
- Each includes an immediate action recommendation
- These are the "aha moments" — what a human under pressure would miss

---

### Time Estimation

After Phase 1 completes (domain classified), the chain estimates
its own completion time:

```
AFTER PHASE 1:
  Domain: COMPLICATED
  Route: STANDARD_PATH
  Estimated remaining time: ~6-8 minutes
    Phase 2 (differential diagnosis): ~3 min
    Phase 3 (deep analysis): ~3 min
    Phase 4 (communication): ~2 min

  Running differential diagnosis with 4 hypotheses...
```

**Estimation rules**:
```
FAST PATH (SIMPLE):     ~2-3 min remaining (skip Phase 2)
STANDARD (COMPLICATED): ~6-8 min remaining
DEEP (COMPLEX):         ~10-12 min remaining
EXPLORATORY (CHAOTIC):  ~8-10 min remaining (broader but shallower)
```

Displayed to user immediately after Phase 1 gate decision.
Updated if Phase 2 loops or tools timeout.

---

### Progress Indicators

The user should never stare at a blank screen. Real-time progress:

```
Phase 1: PERCEIVE ████████████████████ COMPLETE (12/12 steps, 47s)
  ✓ Alert resolved: checkout-error-rate on checkout-service
  ✓ 6/6 signal sources gathered (0 degraded)
  ✓ IS/IS NOT matrix: 7 dimensions analyzed
  ✓ Domain: COMPLICATED | Severity: P3 | Route: STANDARD

Phase 2: COMPREHEND ██████████░░░░░░░░░░ IN PROGRESS (4/7 steps)
  ✓ 4 hypotheses generated
  → Testing H1: deploy regression (tool call in progress...)
  → Testing H2: connection pool exhaustion (queued)
  → Testing H3: upstream dependency (queued)
  → Testing H4: config drift (queued)

Estimated completion: ~5 min remaining
```

**Rendering rules**:
- Progress bar per phase (using `hugr_theme.primary_color`)
- Checkmarks for completed steps (`hugr_theme.success_color`)
- Arrow for in-progress step (`hugr_theme.accent_color`)
- Real-time update as steps complete
- Phase summary appears when phase completes

**Responsibility**: Progress indicators are emitted by the **chain runner
infrastructure**, not by individual cognitive steps. The runner tracks
step completion events and renders progress. Steps don't know about the UI.

---

### Brand & Theming

All HuGR output documents carry the HuGR visual identity.
The theme is not yet defined — this section establishes the
contract so all outputs are theme-ready from day one.

```
THEME CONTRACT:

Every output document references a theme object:
  hugr_theme:
    logo:             asset_ref       # HuGR logo (SVG/PNG)
    wordmark:         asset_ref       # HuGR wordmark
    primary_color:    string          # brand primary
    accent_color:     string          # brand accent
    background:       string          # document background
    surface:          string          # card/section background
    text_primary:     string          # main text color
    text_secondary:   string          # muted text color
    text_mono:        string          # monospace/code text color
    success_color:    string          # green family
    warning_color:    string          # amber family
    error_color:      string          # red family
    info_color:       string          # blue family
    font_heading:     string          # heading font family
    font_body:        string          # body font family
    font_mono:        string          # monospace font family
    border_radius:    string          # corner rounding
    shadow_style:     string          # shadow treatment

RULES:
  - No hardcoded colors in output templates. Always reference theme tokens.
  - No hardcoded fonts. Always reference theme font tokens.
  - Every output document includes HuGR header:
      [logo] HuGR Incident Diagnosis · [run_id] · [date]
  - Every output document includes HuGR footer:
      "Generated by HuGR · Evidence-backed · Human-reviewed"
  - Visual elements (tables, diagrams, bars) use theme colors
  - Severity colors map through theme (P1→error, P2→warning, etc.)
  - Confidence bar uses theme gradient (error→warning→success)

PLACEHOLDER (until theme is defined):
  All visual specs in this document use placeholder values.
  When hugr_theme is defined, replace placeholders with theme tokens.
  The structure and layout remain unchanged — only colors/fonts swap.

IMPLEMENTATION:
  Output templates consume hugr_theme as a parameter.
  Zero visual decisions are made at chain runtime — all come from theme.
  Theme change = every past and future output updates automatically.
```

---

### Output Document Structure

The final output document has this exact structure.
All visual elements reference `hugr_theme` tokens (placeholders until theme is defined):

```
╔══════════════════════════════════════════════════════════════╗
║  [hugr_theme.logo] HuGR INCIDENT DIAGNOSIS                  ║
║  checkout-service · P3 · 2026-03-16                        ║
║  Confidence: MEDIUM (73%) · Duration: 47 min               ║
║  ⚠ DRAFT — AI GENERATED, REQUIRES HUMAN REVIEW             ║
╚══════════════════════════════════════════════════════════════╝

┌─ EXECUTIVE SUMMARY (from step 4.5a) ────────────────────────┐
│ 3 sentences. Business impact. Current status. Zero jargon.  │
└─────────────────────────────────────────────────────────────┘

┌─ BUSINESS IMPACT SUMMARY (from step 4.5a) ──────────────────┐
│ Transactions affected, revenue impact, SLO implications,    │
│ support ticket forecast, prevention effort estimate.        │
└─────────────────────────────────────────────────────────────┘

┌─ IS / IS NOT MATRIX ────────────────────────────────────────┐
│ [visual table — 7 dimensions]                               │
└─────────────────────────────────────────────────────────────┘

┌─ VISUAL TIMELINE ───────────────────────────────────────────┐
│ [vertical timeline with evidence links]                     │
└─────────────────────────────────────────────────────────────┘

┌─ DIAGNOSIS ─────────────────────────────────────────────────┐
│ Working diagnosis statement                                 │
│ Confidence explanation (visual + text)                       │
│ Fault tree (visual)                                         │
│ Eliminated hypotheses (with reasons)                        │
└─────────────────────────────────────────────────────────────┘

┌─ CONTRIBUTING FACTORS ──────────────────────────────────────┐
│ Ranked factors with category, role (DIRECT/ENABLING),       │
│ nature (POINT/SYSTEMIC), evidence links                     │
│ Cross-category connections highlighted                      │
└─────────────────────────────────────────────────────────────┘

┌─ BARRIER ANALYSIS ──────────────────────────────────────────┐
│ Swiss Cheese diagram (visual)                               │
│ Barriers held / failed / missing                            │
│ "How the holes aligned" narrative                           │
└─────────────────────────────────────────────────────────────┘

┌─ DEPTH ANALYSIS ────────────────────────────────────────────┐
│ 5 Whys chain with evidence at each level                    │
│ Drift assessment: POINT or SYSTEMIC                         │
│ If SYSTEMIC: drift indicators                               │
└─────────────────────────────────────────────────────────────┘

┌─ 🛡️ WHAT WENT WELL ─────────────────────────────────────────┐
│ Barriers that held + what they prevented                    │
│ Effective response actions                                  │
└─────────────────────────────────────────────────────────────┘

┌─ 💡 NON-OBVIOUS FINDINGS ──────────────────────────────────┐
│ Insights a human would likely miss                          │
│ Drifted thresholds, missing barriers, systemic patterns     │
└─────────────────────────────────────────────────────────────┘

┌─ ADVERSARIAL REVIEW ────────────────────────────────────────┐
│ Contradictions tested                                       │
│ Alternative explanations considered                         │
│ Assumptions exposed                                         │
│ Cognitive biases checked                                    │
│ Verdict: HOLDS / WEAKENED / REJECTED                        │
└─────────────────────────────────────────────────────────────┘

┌─ WHAT WE DON'T KNOW ───────────────────────────────────────┐
│ Data gaps                                                   │
│ Untested hypotheses                                         │
│ What would change the diagnosis                             │
└─────────────────────────────────────────────────────────────┘

┌─ ACTION ITEMS ──────────────────────────────────────────────┐
│ Ranked by priority, linked to factors and barriers          │
│ Each: title, category, rationale, suggested owner/deadline  │
│ Monitoring improvements with Datadog query hints            │
└─────────────────────────────────────────────────────────────┘

┌─ APPENDIX ──────────────────────────────────────────────────┐
│ Evidence ledger (full audit trail)                          │
│ Tool calls log                                              │
│ Chain metadata (run_id, route, timing, degradation)         │
│ Links to Datadog (monitors, traces, dashboards)             │
└─────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────┐
│ Generated by HuGR · Evidence-backed · Human-reviewed        │
│ [hugr_theme.wordmark]                                       │
└─────────────────────────────────────────────────────────────┘
```

---

### Insight Detection Rules

Step 4.2 (diagnosis report) must actively scan for non-obvious findings.
These are the "aha moments" that differentiate the chain from a human.

```
INSIGHT TYPES TO DETECT:

  DRIFTED_THRESHOLD:
    Monitor exists but threshold hasn't been updated relative to
    current baseline. Detect: threshold > 10x current baseline.

  ORPHANED_MONITOR:
    Monitor exists for a component that no longer exists or has
    been renamed. Detect: monitor references unknown service/metric.

  MISSING_BARRIER:
    A standard barrier (canary deploy, circuit breaker) that exists
    for peer services but not for the affected service.
    Detect: compare barrier coverage across similar services.

  REPEATED_PATTERN:
    Same archetype occurred on same service recently.
    (Requires historical data — flag as "unable to check" in v1.3,
    available when historical incident DB is implemented.)

  COVERAGE_GAP:
    SLO exists but doesn't cover the failure mode that occurred.
    Detect: SLO query doesn't include the affected endpoint/operation.

  SILENT_FAILURE:
    An error was occurring for longer than the monitoring detected.
    Detect: log timestamps show errors starting before monitor triggered.

  CORRELATION_WITHOUT_CAUSATION:
    A change coincided with onset but is demonstrably unrelated.
    Flag explicitly to prevent future investigators from chasing it.
```

**DOD for insight detection**:
- Step 4.2 checks ALL insight types against available data
- Each detected insight flagged as NON-OBVIOUS in the report
- Each insight includes action recommendation
- Insights without sufficient evidence are listed as "UNABLE TO CHECK — data needed: [X]"

---

## Not In v1.5 (Future Versions)

- [ ] Multi-model adversarial (step 3.4 run by a different LLM)
- [ ] Historical incident similarity search (pattern match against past incidents DB)
- [ ] Multi-service parallel chains (spawn sub-chains for each affected service)
- [ ] Graph context integration (Ontology Flow node as input enrichment)
- [ ] Feedback loop (human corrections update archetype library and DOD weights)
- [ ] Confidence calibration (track predicted vs actual accuracy, adjust thresholds)
- [ ] Custom archetype library (org-specific incident patterns added by users)
- [ ] Streaming output (emit results as steps complete, don't wait for full chain)
- [ ] Interactive mode (human can inject context mid-chain at decision gates)
- [ ] Weighted degradation (source relevance affects degradation penalty after diagnosis established)
