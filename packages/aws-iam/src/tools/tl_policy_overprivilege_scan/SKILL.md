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

<!-- Rules below are generated from skill.ts (injected verbatim into responses). Edit skill.ts, then re-run scripts/gen-skill-md.mts. -->

## Always
- Quote the headline: N policies with wildcards, blast radius $X, risk score, confidence — and always say the $ figure is a cost-model estimate (impact.cost_model.assumptions), not a measured loss.
- Never apply a policy change without human approval; create-policy-version / put-*-policy / permissions boundaries are proposals.
- Before scoping a policy down, check access_advisor.used so you do not remove a service a workload still calls.

## By verdict
### critical_overprivilege
- Critical: full admin, NotAction, or a privilege-escalation path is attached to live principals — fix these first, in next_actions order.

### overprivileged
- Over-privileged but no admin-equivalent path: schedule scoping per policy, starting with the largest blast radius.

### least_privilege
- No wildcard or escalation grants found in the scanned scope; mention the scope (Local vs All) when reporting.

### inconclusive
- Neither managed nor inline policies could be read: fix iam:ListPolicies / iam:GetPolicyVersion permissions and re-run.

## By tag (root cause, finding type, degraded source)
### full_admin
- Action "*" + Resource "*" is account takeover: replace with a scoped version or detach; break-glass roles should require MFA conditions.

### not_action
- Allow + NotAction grants every action not listed (including future services): rewrite as an explicit Allow list.

### privilege_escalation
- Privilege-escalation path (e.g. iam:PassRole + ec2:RunInstances): add a permissions boundary or scope PassRole to specific role ARNs with iam:PassedToService.

### cross_policy
- Cross-policy escalation: no single policy looks dangerous, the combination on one principal is — fix at the principal (boundary), not per policy.

### service_wildcard
- service:* wildcards: replace with the actions Access Advisor / Access Analyzer show as used.

### access_advisor_missing
- Access Advisor unavailable: unused-permission evidence is missing — do not claim permissions are unused.

### inventory_assumed
- Resource counts were assumed: pass resource_inventory for a defensible $ blast radius.

## Reading the numbers
- decision.score is account risk 0-100 = 100 × (1 − Π(1 − 0.8 × policy_weight × attached)); unattached policies count 30%.
- policy weight is the strongest finding: full_admin 1.0, iam:*/sts:*/organizations:* 0.9, escalation 0.9, NotAction 0.85, Action * 0.8; Conditions multiply by 0.6.
- blast_radius_usd = Σ reachable resources × per-resource exposure value (cost_model.parameters); expected_annual_loss_usd applies the per-principal compromise probability.
- onset.first_breach_at is the CreateDate of the default policy version that introduced the wildcard (when it became effective).
