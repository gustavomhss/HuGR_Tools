---
name: aws_ec2_security_group_audit
version: 1.0.0
description: Playbook for acting on the HuGR envelope returned by aws_ec2_security_group_audit ("N rules overly permissive, residual risk X").
---

# Skill: EC2 security group audit

Use this tool for exposure reviews, after an alert about an open port, or before/after a change
window. It is **read-only**; every revoke/authorize/delete in `next_actions` is a proposal with the
exact CLI command. Matching rules below are injected into each response under `skill.rules`.

## How to call

```json
{ "vpc_id": "vpc-0123456789abcdef0", "include_flow_logs": true, "flow_log_lookback_hours": 24,
  "permissive_threshold": 35, "extra_sensitive_ports": [8443] }
```

Omit `vpc_id` to audit every group in the region (`limit` caps it; `scope.next_cursor` continues).
`vpc_id` additionally enables the authoritative stale-reference check.

## Scoring model

| factor | values |
|---|---|
| source breadth | internet 1.0 · wide public (< /24) 0.7 · cross-account/peered SG 0.3 · wide private (≤ /16) 0.25 · narrow public 0.15 · prefix list 0.1 · SG ref / narrow private 0.05 |
| port sensitivity | all traffic / all ports / admin (22, 23, 3389, 5900, 5985-6) 1.0 · data (DB, cache, search, k8s, docker …) 0.9 · range ≥ 1000 0.8 · range ≥ 10 0.5 · other 0.35 · web 80/443 0.15 · icmp 0.1 |
| exposure (ENI join) | attached ENI with public IP 1.0 · attached private 0.5 · unattached 0.2 |
| traffic (flow-log join) | public flows observed 1.2 · covered but idle 0.9 · unknown 1.0 |

A rule is **overly permissive** when `intrinsic = 100 × source × port ≥ permissive_threshold` (ingress only).
The account score is a noisy-OR over ingress rule risks; residual risk is the same formula after each
recommended fix (source narrowed to a /32 or SG reference, unused groups deleted).

## Workflow for the calling agent

1. Quote `decision.headline` (N permissive, risk, residual risk, confidence).
2. Read `degraded[]` and state what could not be proven (e.g. traffic evidence without flow logs).
3. Walk `next_actions` in order; `expected_score_after` shows the cumulative residual risk.
4. Use `memory.new_items` to call out rules added since the previous audit; `memory.resolved_items` for fixed ones.

## Verdicts

| verdict | meaning |
|---|---|
| critical_exposure | at least one permissive rule with risk ≥ 80 (internet + sensitive/all ports on a public ENI) |
| overly_permissive | permissive rules exist, none critical as deployed |
| hygiene_only | only unused groups or cross-account/stale references |
| clean | nothing above threshold |
| inconclusive | DescribeSecurityGroups failed |
