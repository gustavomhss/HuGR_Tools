// Skill block for aws_cloudwatch_alarm_triage.

import { crossSystemActions, shq, type NextAction, type Skill } from "@hugr-datadog/shared/incident/protocol";
import { TOOL, type AlarmVerdict } from "./verdict.js";

const dim = (v: AlarmVerdict, ...names: string[]): string | null =>
  v.firstMover.e.dimensions.find((d) => d.Name && names.includes(d.Name))?.Value ?? null;

/**
 * Build the skill for one alarm-triage verdict.
 * @param v alarm verdict
 */
export function buildSkill(v: AlarmVerdict): Skill {
  const fm = v.firstMover.e;
  const reg = v.region ? ` --region ${v.region}` : "";
  const since = v.firstMover.onsetMs !== null ? new Date(v.firstMover.onsetMs - 30 * 60_000).toISOString() : null;
  const ratio = fm.currentValue !== null && fm.threshold !== 0 ? (fm.currentValue / fm.threshold).toFixed(2) : "n/a";
  const fmWhen = `${fm.alarmName} is the first mover (${fm.metric}=${fm.currentValue?.toFixed(2) ?? "n/a"}, ${ratio}× threshold ${fm.threshold})`;
  const actions: NextAction[] = [];

  const layerAction = ((): NextAction | null => {
    switch (v.firstMover.layer) {
      case "DATABASE": {
        const db = dim(v, "DBInstanceIdentifier", "DBClusterIdentifier", "TableName") ?? "<DB_ID>";
        return fm.namespace === "AWS/DynamoDB"
          ? { action: `Check DynamoDB table ${db} capacity and throttling`, when: fmWhen, expected_outcome: "Provisioned vs consumed capacity; switch to on-demand or raise capacity if throttled.", command: `aws dynamodb describe-table --table-name ${shq(db)}${reg} --query 'Table.{Billing:BillingModeSummary,RCU:ProvisionedThroughput}'` }
          : { action: `Inspect RDS ${db}: recent events, then top SQL in Performance Insights`, when: fmWhen, expected_outcome: "Failover/storage/maintenance event or a blocking query identified as the trigger.", command: `aws rds describe-events --source-identifier ${shq(db)} --source-type ${fm.dimensions.some((d) => d.Name === "DBClusterIdentifier") ? "db-cluster" : "db-instance"} --duration 360${reg} && aws rds describe-db-instances --db-instance-identifier ${shq(db)}${reg} --query 'DBInstances[0].{Status:DBInstanceStatus,Class:DBInstanceClass,MultiAZ:MultiAZ}'` };
      }
      case "LOAD_BALANCER": {
        const tg = dim(v, "TargetGroup");
        return { action: "Check target health behind the load balancer", when: fmWhen, expected_outcome: "Unhealthy targets and their reason codes (failed health checks, deregistration, timeouts).", command: tg ? `aws elbv2 describe-target-health --target-group-arn "$(aws elbv2 describe-target-groups --names ${shq(tg.split("/")[1] ?? tg)}${reg} --query 'TargetGroups[0].TargetGroupArn' --output text)"${reg}` : `aws elbv2 describe-load-balancers${reg} --query 'LoadBalancers[].{N:LoadBalancerName,S:State.Code}'` };
      }
      case "FUNCTION": {
        const fn = dim(v, "FunctionName") ?? "<FUNCTION>";
        return { action: `Roll Lambda ${fn} back to the previous published version if it changed recently`, when: `${fmWhen} and LastModified is after the breach onset${since ? ` (${since})` : ""}`, expected_outcome: "Errors/throttles return under threshold within one evaluation period.", command: `aws lambda get-function-configuration --function-name ${shq(fn)}${reg} --query '{Modified:LastModified,Version:Version,Concurrency:ReservedConcurrentExecutions}' && aws lambda list-versions-by-function --function-name ${shq(fn)}${reg} --query 'Versions[-2:].Version'` };
      }
      case "CONTAINER": {
        const cluster = dim(v, "ClusterName") ?? "<CLUSTER>";
        const svc = dim(v, "ServiceName") ?? "<SERVICE>";
        return { action: `Check ECS service ${svc} deployments and stopped-task reasons`, when: fmWhen, expected_outcome: "A rollout in progress or tasks stopping (OOM / health check) explains the breach; roll back the task definition if a deployment started near onset.", command: `aws ecs describe-services --cluster ${shq(cluster)} --services ${shq(svc)}${reg} --query 'services[0].{deployments:deployments[].{s:status,td:taskDefinition,at:createdAt,rollout:rolloutState},events:events[:5].message}'` };
      }
      case "COMPUTE": {
        const id = dim(v, "InstanceId");
        const asg = dim(v, "AutoScalingGroupName");
        return { action: "Check instance status checks / scaling activity", when: fmWhen, expected_outcome: "Impaired instance or failed scale-out identified.", command: id ? `aws ec2 describe-instance-status --instance-ids ${shq(id)} --include-all-instances${reg}` : `aws autoscaling describe-scaling-activities --auto-scaling-group-name ${shq(asg ?? "<ASG>")} --max-items 5${reg}` };
      }
      case "QUEUE": {
        const q = dim(v, "QueueName") ?? "<QUEUE>";
        return { action: `Check queue ${q} backlog and consumers`, when: fmWhen, expected_outcome: "Backlog age/depth confirms stalled consumers; scale consumers or redrive the DLQ.", command: `aws sqs get-queue-attributes --queue-url "$(aws sqs get-queue-url --queue-name ${shq(q)}${reg} --query QueueUrl --output text)" --attribute-names ApproximateNumberOfMessages ApproximateNumberOfMessagesNotVisible${reg}` };
      }
      default: return null;
    }
  })();
  if (layerAction) actions.push(layerAction);

  if (v.code === "CASCADE") {
    actions.push({
      action: `Work only on ${fm.alarmName}; treat ${v.cascade.length - 1} later alarm(s) as symptoms`,
      when: `${v.cascade.length} alarms breached within 15 min, ${fm.alarmName} first`,
      expected_outcome: "Downstream alarms clear on their own once the first mover recovers.",
      command: `aws cloudwatch describe-alarms --alarm-names ${v.cascade.map((r) => shq(r.e.alarmName)).join(" ")}${reg} --query 'MetricAlarms[].{N:AlarmName,S:StateValue,At:StateUpdatedTimestamp}' --output table`,
    });
  }
  const flapper = v.rows.find((r) => r.flaps >= 3);
  if (flapper) {
    actions.push({
      action: `Review threshold / DatapointsToAlarm on ${flapper.e.alarmName}`,
      when: `${flapper.flaps} OK→ALARM transitions in the lookback window (≥3)`,
      expected_outcome: "Evaluation settings that cause flapping; consider M-of-N (DatapointsToAlarm) or anomaly detection.",
      command: `aws cloudwatch describe-alarms --alarm-names ${shq(flapper.e.alarmName)}${reg} --query 'MetricAlarms[0].{Eval:EvaluationPeriods,DTA:DatapointsToAlarm,Period:Period,Threshold:Threshold}'`,
    });
  }
  actions.push({
    action: `Pull the full-resolution metric for ${fm.alarmName} around the onset`,
    when: v.firstMover.onsetMs !== null ? `breach onset ${new Date(v.firstMover.onsetMs).toISOString().slice(0, 16)}Z — window starts 30 min earlier` : "onset unknown — last 2h",
    expected_outcome: "Exact shape of the breach (step = change/deploy, ramp = saturation/leak).",
    command: `aws cloudwatch get-metric-statistics --namespace ${shq(fm.namespace)} --metric-name ${shq(fm.metric)}${fm.dimensions.length ? ` --dimensions ${fm.dimensions.map((d) => shq(`Name=${d.Name},Value=${d.Value}`)).join(" ")}` : ""} --statistics ${fm.statistic || "Average"} --period 60 --start-time ${since ?? "$(date -u -d '-2 hours' +%FT%TZ)"} --end-time "$(date -u +%FT%TZ)"${reg}`,
  });
  actions.push(...crossSystemActions(v.verdict.join, v.config, v.verdict.confidence, TOOL));

  return {
    intent: "Decide which firing CloudWatch alarm is the cause and which are symptoms, how long it has been breaching, whether users are affected (Cloudflare/Datadog), and the one command to run next.",
    how_to_read: "Breach onset = first datapoint of the trailing run that violates the alarm's own ComparisonOperator (falls back to StateUpdatedTimestamp). First mover = earliest onset; alarms breaching within 15 min of it form the cascade. Join correlates the first mover's metric with Cloudflare 5xx and Datadog errors. Confidence = evidence − listed degraded penalties.",
    next_actions: actions,
    caveats: [
      "Only metric alarms are triaged (composite alarms are not expanded); at most 10 firing alarms are enriched.",
      "Impact uses Sum-statistic error-count alarms when firing, else Datadog errors; otherwise $ impact is per-minute only.",
      "Read-only: every command is for a human to run with their own AWS credentials.",
    ],
  };
}
