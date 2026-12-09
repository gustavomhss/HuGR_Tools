# DAG — aws_ec2_security_group_audit

```mermaid
flowchart LR
  IN[/"input: group_ids | vpc_id, limit, cursor,\ninclude_flow_logs, lookback, threshold"/] --> V{zod valid?}
  V -- no --> ERR[["throw invalid_params"]]
  V -- yes --> S1 & S2 & S3

  subgraph Sources ["Sources (parallel; DegradedTracker.attempt + throttle retry + pagination)"]
    S1["ec2:DescribeSecurityGroups\n(paginated, limit/cursor)"]
    S2["ec2:DescribeNetworkInterfaces\n(paginated)"]
    S3["ec2:DescribeStaleSecurityGroups\n(only with vpc_id)"]
  end

  S1 -- fail --> INC["inconclusive envelope\n(confidence ≤ 0.1, last known risk from memory)"]
  S1 -- truncated --> P1["partial_data (-10%) + next_cursor"]
  S2 -- denied --> G2["degraded ENI (-30%) → exposure unknown,\nunused groups not claimed"]
  S3 -- fail --> G3["degraded stale refs (-2%)"]

  S1 --> J1{{"JOIN GroupId ∈ ENI.Groups"}}
  S2 --> J1
  J1 --> EXP["exposure per SG:\npublic_attached / private_attached / unattached\n+ internet-exposed ENIs"]
  EXP --> FL1["ec2:DescribeFlowLogs\nresource-id ∈ {vpc, subnet, eni}"]
  FL1 -- none / S3 only --> G4["degraded vpc_flow_logs (-10%)"]
  FL1 --> FL2["logs:StartQuery → GetQueryResults (poll)\nACCEPT ∧ public srcAddr ∧ interfaceId ∈ exposed\nstats hits, distinct src, min(@timestamp) by eni, dstPort"]
  FL2 -- fail/timeout --> G5["degraded logs.Insights (-10%)"]
  FL2 --> J2{{"JOIN interfaceId + dstPort ∈ rule range"}}
  EXP --> J2
  S1 --> J3{{"JOIN UserIdGroupPairs.GroupId\n(cross-account / peered / stale)"}}
  S3 --> J3

  J2 --> SC["Rule scorer\nintrinsic = 100 × source × port\nrisk = intrinsic × exposure × traffic\npermissive ⇔ intrinsic ≥ threshold"]
  J3 --> SC
  SC --> RES["Residual per rule after fix\n(/32 or SG-ref, SSM for admin, delete unused)"]
  SC --> AGG["Account risk = noisy-OR(0.7 × risk)\nresidual = noisy-OR(residuals)"]
  RES --> AGG
  AGG --> DEC["Decision: verdict · N permissive · risk · residual ·\nconfidence = 0.95 × Π(1−penalty)"]
  G2 & G3 & G4 & G5 & P1 --> DEC
  DEC --> M[("memory: risk, residual, permissive keys,\nfirst_seen per rule")]
  M --> ON["Onset: first public flow (flow logs)\nelse earliest rule first_seen (memory)"]
  J2 --> ON
  DEC --> IMP["Impact: SGs, exposed ENIs/instances/public IPs,\nsensitive ports open to internet"]
  DEC --> NA["next_actions: revoke(+authorize narrow) JSON,\ndelete unused, stale refs, enable flow logs\n(each with cumulative expected_score_after)"]
  DEC --> SK["Skill injection (verdict + port classes +\ntraffic + degraded tags)"]
  ON & IMP & NA & SK & M --> OUT[/"HuGR envelope (hugr/1)"/]
```
