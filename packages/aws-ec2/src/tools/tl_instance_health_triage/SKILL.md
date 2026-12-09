---
name: aws_ec2_instance_health_triage
version: 1.0.0
description: Playbook for acting on the HuGR envelope returned by aws_ec2_instance_health_triage (EC2 + CloudWatch + Datadog joined health triage).
---

# Skill: EC2 instance health triage

Use this tool when an EC2 instance is alerting, unreachable, slow, or scheduled for an AWS event.
It is **read-only**: every remediation in `next_actions` is a recommendation with the exact CLI
command; nothing is executed by the tool. The rules below are injected into each response under
`skill.rules` (only the ones relevant to the verdict / root cause / degraded sources).

## How to call

```json
{ "instance_id": "i-0abc1234def567890", "lookback_minutes": 180, "period_seconds": 300,
  "thresholds": { "cpu_pct": 90, "cpu_credit_floor": 5, "min_consecutive": 2 },
  "downtime_cost_per_hour_usd": 1200 }
```

Datadog joins only when the caller sends `DD-API-KEY` + `DD-APPLICATION-KEY` (optional `DD-SITE`)
headers. The join key defaults to the tag `instance-id:<id>`; pass `datadog_scope` (e.g. `host:web-1`)
when your hosts are tagged differently.

## Workflow for the calling agent

1. Read `decision.headline` — it carries the verdict, root cause, health score, onset and confidence.
2. Check `degraded[]`. Each entry lowers `decision.confidence`; mention missing sources to the user.
3. Use `onset.first_breach_at` to look for the change that caused it (deploys, SG edits, AWS events).
4. Use `memory.deltas` / `memory.trend` to say whether it is getting better or worse since the last run.
5. Present `next_actions` in rank order. Ask before running any action with `mutating: true`.

## Verdicts

| verdict | meaning |
|---|---|
| healthy | no breached signal |
| at_risk | weak signals or a pending scheduled event only |
| degraded | running and passing status checks, but constrained (credits, CPU, memory, disk, EBS, network) |
| impaired | an AWS status check (system / instance / attached EBS) is failing |
| not_running | state is stopped / stopping / terminated / pending |
| inconclusive | every anchor source failed |

<!-- Rules below are generated from skill.ts (injected verbatim into responses). Edit skill.ts, then re-run scripts/gen-skill-md.mts. -->

## Always
- Act on decision.verdict + findings.root_cause, not on raw metrics; quote decision.score and decision.confidence when reporting.
- Never run a mutating next_action (mutating=true) without explicit human approval; the tool itself is read-only.
- If degraded is non-empty, say which sources were missing and that confidence was lowered accordingly.

## By verdict
### impaired
- Status checks are failing: prefer replacement (ASG set-instance-health) or stop/start over reboot when the system check failed.

### degraded
- Instance is up but constrained: confirm the saturating resource before resizing; do not restart a healthy-but-busy instance.

### at_risk
- No outage yet: schedule the remediation before scheduled_event_deadline in impact.blast_radius.

### not_running
- Read StateReason before restarting; a Spot interruption or user-initiated stop must not be 'fixed' by starting it.

### inconclusive
- Every anchor source failed: fix permissions (see degraded) and re-run before drawing any conclusion.

### healthy
- Healthy: report the baseline and stop; re-run later to get memory deltas.

## By tag (root cause, finding type, degraded source)
### hardware_system
- System check failure = AWS host problem: a reboot stays on the same host; stop/start migrates (EBS-backed only).

### scheduled_retirement
- Scheduled retirement/stop: stop/start before NotBefore to choose the timing yourself.

### guest_os
- Instance check failure with a healthy system check = guest problem: read console output first, then reboot.

### cpu_credit_exhaustion
- Burstable credits exhausted: switch to unlimited or a fixed-performance family; this is a cost decision—show surplus_charged.

### resource_saturation
- Saturation: correlate with Datadog process/memory data before resizing.

### ebs_storage
- EBS issue: check volume status and burst balance; gp2→gp3 removes burst dependence.

### network
- Network signal: check SG/NACL/route changes around onset.first_breach_at before touching the instance.

### datadog
- Datadog join missing: CloudWatch alone cannot see memory/disk inside the guest—say so.

## Reading the numbers
- decision.score is a health score 0-100 (100 = healthy).
- causes[].score is noisy-OR evidence strength 0-1; >=0.5 is actionable, >=0.8 is strong.
- onset.first_breach_at is the first breaching period of the root-cause signal (or AWS ImpairedSince).
- memory.deltas compare against the previous run for this instance; memory.baseline is an EWMA of prior runs.
