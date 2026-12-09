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
