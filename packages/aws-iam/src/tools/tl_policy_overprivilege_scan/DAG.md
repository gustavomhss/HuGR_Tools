# DAG — aws_iam_policy_overprivilege_scan

```mermaid
flowchart LR
  IN[/"input: scope, only_attached, limit, include_inline,\naccess advisor opts, resource_inventory, cost_model"/] --> V{zod valid?}
  V -- no --> ERR[["throw invalid_params"]]
  V -- yes --> L1 & L2 & L3

  subgraph Sources ["Sources (DegradedTracker.attempt + throttle retry + Marker pagination + mapLimit 5)"]
    L1["iam:ListPolicies\n(Scope, OnlyAttached)"]
    L2["iam:ListRoles + ListUsers →\nList*Policies → Get*Policy (inline)"]
    L3["iam:GetAccountSummary"]
    V1["iam:GetPolicyVersion (default)\n→ document + CreateDate"]
    E1["iam:ListEntitiesForPolicy\n(flagged or escalation-relevant only)"]
    AA["iam:GenerateServiceLastAccessedDetails →\nGetServiceLastAccessedDetails (poll)\n(top-K flagged by blast radius)"]
  end

  L1 & L2 -- both fail --> INC["inconclusive envelope (confidence ≤ 0.1)"]
  L1 -- fail --> G1["degraded ListPolicies (-50%)"]
  L2 -- fail/cap --> G2["degraded inline (-15%) / partial"]
  V1 -- some fail --> G3["partial GetPolicyVersion"]
  E1 -- denied --> G4["degraded entities (-15%) → $0 for unjoined"]
  AA -- fail/timeout --> G5["degraded AccessAdvisor (-8%)"]
  INV{{"resource_inventory given?"}} -- no --> G6["degraded resource_inventory (-10%)\ncounts ASSUMED"]

  L1 --> V1
  V1 --> P["parseDocument (URL-decode, Allow only)"]
  L2 --> P
  P --> AN["Statement analyzer\nfull_admin · action/service/partial wildcard ·\nresource_wildcard · NotAction · NotResource ·\nCondition ×0.6"]
  P --> ESC["Escalation matcher (22 paths, glob-aware,\nNotAction-aware)"]
  AN & ESC --> E1
  E1 --> J1{{"JOIN PolicyArn → users/roles/groups"}}
  L2 --> J2{{"JOIN principal → inline docs"}}
  J1 & J2 --> XP["Cross-policy escalation\n(union of grants per principal − per-policy paths)"]
  J1 & J2 --> AA
  AA --> J3{{"JOIN ServiceNamespace\ngranted ↔ last accessed (unused_days)"}}

  AN & ESC & XP --> CM["Cost model: reachable services ×\nresources × usd/resource × (write?1:read_factor)\nadmin-equivalent ⇒ all services"]
  INV --> CM
  CM --> DEC["Decision: verdict · N wildcard policies ·\nblast radius $ · risk = noisy-OR(0.8 × weight × attached) ·\nconfidence = 0.92 × Π(1−penalty)"]
  J3 --> DEC
  G1 & G2 & G3 & G4 & G5 & G6 --> DEC
  V1 -- CreateDate --> ON["Onset: earliest default-version CreateDate\nof a flagged policy (else memory first_seen)"]
  DEC --> M[("memory: risk, N, $, escalation count,\nfinding keys + first_seen")]
  DEC --> IMP["Impact: principals, services, $ blast radius,\nexpected annual loss, cost_model.assumptions"]
  DEC --> NA["next_actions: create-policy-version / put-*-policy /\npermissions boundary / Access Analyzer policy generation\n(cumulative expected_score_after)"]
  DEC --> SK["Skill injection (verdict + finding types +\ncross_policy + degraded tags)"]
  ON & M & IMP & NA & SK --> OUT[/"HuGR envelope (hugr/1)"/]
```
