---
name: aws_iam_policy_overprivilege_scan
version: 1.0.0
description: Playbook for acting on the HuGR envelope returned by aws_iam_policy_overprivilege_scan ("N policies with wildcards, blast radius $X").
---

# Skill: IAM policy over-privilege scan

Use this tool for least-privilege reviews, after an access-key leak, or before granting a new
workload access. It is **read-only** (IAM List/Read calls; `GenerateServiceLastAccessedDetails` only
starts an Access Advisor report job). Every fix in `next_actions` is a proposal with an exact command.

## How to call

```json
{ "scope": "Local", "only_attached": true, "limit": 200, "include_inline": true,
  "include_access_advisor": true, "unused_days": 90,
  "resource_inventory": { "s3": 120, "rds": 8, "dynamodb": 14, "secretsmanager": 40 },
  "cost_model": { "per_resource_usd": { "rds": 50000 }, "read_only_factor": 0.3 } }
```

## Detection

| finding | weight | notes |
|---|---|---|
| full_admin (`Action "*"` + `Resource "*"`) | 1.0 | account takeover |
| service_wildcard on iam / sts / organizations | 0.9 | |
| privilege_escalation | 0.9 (×0.5 when every action is resource-scoped) | 22 known paths incl. `iam:PassRole` + compute create |
| not_action (Allow + NotAction on `*`) | 0.85 | grants all future services too |
| action_wildcard (`Action "*"` on scoped resources) | 0.8 | |
| service_wildcard on sensitive services | 0.65 | s3, ec2, kms, secretsmanager, lambda, rds, dynamodb … |
| not_resource | 0.5 | |
| service_wildcard (other) | 0.45 | |
| resource_wildcard with write actions | 0.35 | read-only: 0.1 |
| partial_wildcard (`s3:Put*`) | 0.35 write / 0.2 read | |

Any `Condition` multiplies the weight by 0.6. `Deny` statements are never flagged.
**Cross-policy escalation**: when a principal's policies are combined (e.g. one grants
`iam:PassRole`, another `lambda:CreateFunction` + `lambda:InvokeFunction`), the escalation is reported
on the principal even though no single policy is flagged.

## Cost model (blast radius $)

`blast = Σ reachable services × resources(service) × usd_per_resource(service) × (write ? 1 : read_only_factor)`.
Defaults are illustrative and listed in `impact.cost_model.parameters`; supply `resource_inventory`
and `cost_model.per_resource_usd` for a defensible number. Admin-equivalent grants (Action `*`,
NotAction, escalation paths) reach every service in the universe. Policies with no attached principal
have $0 blast radius (latent risk only).

## Workflow for the calling agent

1. Quote `decision.headline` and state that the $ is a model estimate (see assumptions).
2. Read `degraded[]`: missing entities understate blast radius; missing Access Advisor means "unused" cannot be claimed.
3. Work `next_actions` in order; `expected_score_after` is the cumulative account risk after each fix.
4. Use `memory.new_items` to flag wildcard grants introduced since the last scan.

## Verdicts

| verdict | meaning |
|---|---|
| critical_overprivilege | a critical policy is attached to principals, or a cross-policy escalation exists |
| overprivileged | wildcard / escalation findings with weight ≥ 0.3 |
| least_privilege | nothing above low |
| inconclusive | no policy source readable |
