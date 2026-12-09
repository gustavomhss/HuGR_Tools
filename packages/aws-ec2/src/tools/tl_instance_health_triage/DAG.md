# DAG — aws_ec2_instance_health_triage

```mermaid
flowchart LR
  IN[/"input: instance_id, lookback, period, thresholds"/] --> V{zod valid?}
  V -- no --> ERR1[["throw invalid_params"]]
  V -- yes --> A1 & A2

  subgraph Sources ["Sources (parallel, each via DegradedTracker.attempt + throttle retry)"]
    A1["ec2:DescribeInstances"]
    A2["ec2:DescribeInstanceStatus\n(IncludeAllInstances)"]
    M0[("memory.get\nhugr:tool:account:region:instance")]
    C1["cloudwatch:GetMetricData\nCPU avg/max, StatusCheckFailed_*,\nNetworkIn/Out, EBS*Balance%,\nCPUCreditBalance (t2/t3/t4g)"]
    D1["Datadog GET /api/v1/query ×6\ncpu.user/iowait/stolen, mem.pct_usable,\ndisk.in_use, load.norm.1"]
    D2["Datadog GET /api/v1/monitor\ntags=instance-id:id"]
    D3["Datadog GET /api/v1/events"]
  end

  A1 -- NotFound --> ERR2[["throw no_data"]]
  A1 -- AccessDenied --> G1["degraded: ec2.DescribeInstances (-25%)"]
  A2 -- fail/throttle×3 --> G2["degraded: ec2.DescribeInstanceStatus (-30%)"]
  C1 -- no client / denied --> G3["degraded: cloudwatch (-30%)"]
  D1 -- no DD headers / invalid --> G4["degraded: datadog (-10%)"]
  D1 -- some queries fail --> G5["partial_data: datadog.metrics (-3%)"]
  M0 -- store error --> G6["degraded: memory (-2%)"]

  A1 --> J1{{"JOIN InstanceId\nEC2 ↔ status"}}
  A2 --> J1
  A1 --> J2{{"JOIN Dimension InstanceId\nEC2 ↔ CloudWatch"}}
  C1 --> J2
  A1 --> J3{{"JOIN tag instance-id:id\nEC2 ↔ Datadog"}}
  D1 --> J3
  D2 --> J3
  D3 --> J3

  J1 & J2 & J3 --> K["Evidence extractors\n(status impaired, ImpairedSince, sc_* runs,\ncpu≥thr ×k, credits<floor ×k, EBS balance,\nmem/disk/load, net=0 ×k, agent silent,\nnet surge vs memory baseline)"]
  M0 -- EWMA baseline --> K
  K --> CL["Classifier: noisy-OR per cause\nhardware_system · guest_os · ebs_storage ·\ncpu_credit_exhaustion · resource_saturation ·\nnetwork · scheduled_retirement · not_running"]
  K --> CO["Correlations\n(agent silent vs CW data, credit vs steal,\nnet loss vs reachability, system explains instance)"]
  K --> ON["Onset: earliest root-cause breach\n(ImpairedSince | first run ≥k periods)"]
  CL --> DEC["Decision\nverdict · health score 0-100 ·\nconfidence = base × Π(1−penalty) (+0.1 corroborated)"]
  G1 & G2 & G3 & G4 & G5 & G6 --> DEC
  CO --> DEC
  ON --> DEC
  DEC --> IMP["Impact: volumes, ENIs, ASG, public endpoint,\nalerting monitors, event deadline,\n$ = downtime_cost_per_hour × onset hours (optional)"]
  DEC --> NA["next_actions (ranked, exact CLI):\nASG set-instance-health · stop/start ·\nconsole output · credit spec · resize · gp3"]
  DEC --> SK["Skill injection: SKILL.md rules for\nverdict + root cause + degraded tags"]
  DEC --> MP[("memory.put: metrics, cause items,\nEWMA baseline cpu_avg/net_in_avg")]
  MP --> MB["memory block: deltas, trend, new/resolved"]
  IMP & NA & SK & MB & ON & CO --> OUT[/"HuGR envelope (hugr/1) → markdown header + JSON"/]
```
