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

<!-- Rules below are generated from skill.ts (injected verbatim into responses). Edit skill.ts, then re-run scripts/gen-skill-md.mts. -->

## Always
- Report the headline numbers verbatim: N permissive rules, risk score now, residual risk after the ranked fixes.
- Never revoke or delete without explicit human approval; every next_action with mutating=true is a proposal.
- Fix in next_actions order: each expected_score_after is the cumulative residual risk if all previous fixes are applied.

## By verdict
### critical_exposure
- Critical exposure: an admin/data port or all traffic is open to the internet on an ENI with a public IP — escalate now.

### overly_permissive
- Permissive but not internet-critical: batch the fixes into one change window.

### hygiene_only
- Only hygiene issues (unused groups / references): low urgency, but delete unused groups so they are not reattached.

### clean
- Clean: no rule crosses the permissive threshold; memory will flag rules added later.

### inconclusive
- DescribeSecurityGroups failed: no verdict possible — fix ec2:DescribeSecurityGroups permission and re-run.

## By tag (root cause, finding type, degraded source)
### admin
- SSH/RDP open to the internet: prefer SSM Session Manager (no inbound port) over a narrower CIDR.

### all_traffic
- All-traffic ingress: replace with explicit ports that reference the caller's security group, not a CIDR.

### traffic_observed
- Public traffic was observed on this port: restrict to the observed client ranges instead of closing outright.

### traffic_idle
- No public traffic observed in the flow-log window: the rule can be revoked with minimal blast radius.

### flow_logs_missing
- Flow logs unavailable: traffic evidence is unknown, so say that idle-vs-used could not be proven.

### eni_unknown
- ENI lookup failed: exposure (public vs private) is unknown and every group is treated as attached-private.

### cross_account
- Cross-account or peered SG references extend trust to another account — confirm the owner still needs it.

## Reading the numbers
- decision.score is the account risk 0-100 = 100 × (1 − Π(1 − 0.7 × rule_risk/100)) over ingress rules.
- rule intrinsic = 100 × source breadth × port sensitivity; risk = intrinsic × exposure (public 1.0 / private 0.5 / unattached 0.2) × traffic (observed 1.2 / idle 0.9 / unknown 1.0).
- residual_risk is the score after the recommended fix for that rule; decision.counts.residual_risk is the account score after all fixes.
- onset is the first public flow accepted on a permissive rule (flow logs) or, without flow logs, when this tool first saw the rule (memory).
