// next_actions + impact for aws_ec2_instance_health_triage.
// Commands are recommendations only — the tool itself never mutates anything.
import type { Instance, InstanceStatus } from "@aws-sdk/client-ec2";
import type { Impact, NextAction, Onset } from "@hugr-datadog/shared/protocol";
import type { Classification } from "./classify.js";
import type { RootCause } from "./types.js";

const ROOT_DEVICE_EBS = (i?: Instance) => (i?.RootDeviceType ?? "ebs") === "ebs";

export function buildNextActions(c: Classification, id: string, region: string, inst: Instance | undefined, asg: string | null): NextAction[] {
  const r = `--region ${region}`;
  const acts: Omit<NextAction, "rank">[] = [];
  const push = (a: Omit<NextAction, "rank">) => acts.push(a);
  const causes = new Set<RootCause>(c.causes.filter((x) => x.score >= 0.3).map((x) => x.cause));
  const after = (s: number) => Math.min(100, s);

  if (asg && (c.verdict === "impaired" || c.verdict === "not_running")) {
    push({ priority: "critical", action: "Let the Auto Scaling group replace the instance", why: `instance belongs to ASG ${asg}; replacement is faster than in-place repair`, command: `aws autoscaling set-instance-health --instance-id ${id} --health-status Unhealthy ${r}`, api_call: "autoscaling:SetInstanceHealth", mutating: true, expected_score_after: 100 });
  }
  if (causes.has("hardware_system") || causes.has("scheduled_retirement")) {
    push({
      priority: c.verdict === "impaired" ? "critical" : "high",
      action: ROOT_DEVICE_EBS(inst) ? "Stop and start (not reboot) to migrate to healthy hardware" : "Instance-store root: launch a replacement from AMI (stop would lose data)",
      why: "system-level failures / scheduled retirement are fixed by moving to a new host; a reboot stays on the same host",
      command: ROOT_DEVICE_EBS(inst) ? `aws ec2 stop-instances --instance-ids ${id} ${r} && aws ec2 wait instance-stopped --instance-ids ${id} ${r} && aws ec2 start-instances --instance-ids ${id} ${r}` : `aws ec2 create-image --instance-id ${id} --name ${id}-rescue --no-reboot ${r}`,
      api_call: ROOT_DEVICE_EBS(inst) ? "ec2:StopInstances + ec2:StartInstances" : "ec2:CreateImage",
      mutating: true,
      expected_score_after: after(90),
    });
  }
  if (causes.has("guest_os")) {
    push({ priority: "critical", action: "Read the serial console output for kernel panic / OOM / fsck", why: "instance status check failed while the host is healthy → guest-side failure", command: `aws ec2 get-console-output --instance-id ${id} --latest --output text ${r}`, api_call: "ec2:GetConsoleOutput", mutating: false });
    push({ priority: "high", action: "Capture a console screenshot, then reboot if the guest is hung", why: "reboot clears hung kernels; screenshot preserves evidence first", command: `aws ec2 get-console-screenshot --instance-id ${id} ${r} && aws ec2 reboot-instances --instance-ids ${id} ${r}`, api_call: "ec2:GetConsoleScreenshot + ec2:RebootInstances", mutating: true, expected_score_after: after(85) });
  }
  if (causes.has("cpu_credit_exhaustion")) {
    push({ priority: "high", action: "Switch the burstable instance to unlimited credits (or resize to a fixed-performance type)", why: "CPUCreditBalance exhausted → CPU throttled to baseline", command: `aws ec2 modify-instance-credit-specification --instance-credit-specifications InstanceId=${id},CpuCredits=unlimited ${r}`, api_call: "ec2:ModifyInstanceCreditSpecification", mutating: true, expected_score_after: after(85) });
  }
  if (causes.has("resource_saturation")) {
    push({ priority: "high", action: "Confirm the saturating resource over a longer window before resizing", why: "sustained CPU/memory/disk saturation detected", command: `aws cloudwatch get-metric-statistics --namespace AWS/EC2 --metric-name CPUUtilization --dimensions Name=InstanceId,Value=${id} --statistics Average Maximum --period 3600 --start-time $(date -u -d '-7 days' +%FT%TZ) --end-time $(date -u +%FT%TZ) ${r}`, api_call: "cloudwatch:GetMetricStatistics", mutating: false });
    push({ priority: "medium", action: "Resize to the next instance size (requires stop/start)", why: "capacity is the bottleneck if saturation is sustained and not a runaway process", command: `aws ec2 modify-instance-attribute --instance-id ${id} --instance-type Value=<next-size> ${r}`, api_call: "ec2:ModifyInstanceAttribute", mutating: true, expected_score_after: after(85) });
  }
  if (causes.has("ebs_storage")) {
    push({ priority: "high", action: "Inspect attached volumes and their burst balance / status", why: "EBS status check or burst balance breached", command: `aws ec2 describe-volume-status --filters Name=attachment.instance-id,Values=${id} ${r}`, api_call: "ec2:DescribeVolumeStatus", mutating: false });
    push({ priority: "medium", action: "Move gp2 volumes to gp3 with provisioned IOPS/throughput", why: "removes burst-credit dependency", command: `aws ec2 modify-volume --volume-id <vol-id> --volume-type gp3 --iops 6000 --throughput 250 ${r}`, api_call: "ec2:ModifyVolume", mutating: true, expected_score_after: after(85) });
  }
  if (causes.has("network")) {
    push({ priority: "high", action: "Check ENIs, security groups and route path", why: "traffic dropped to zero (or surged vs baseline)", command: `aws ec2 describe-network-interfaces --filters Name=attachment.instance-id,Values=${id} ${r}`, api_call: "ec2:DescribeNetworkInterfaces", mutating: false });
  }
  if (c.verdict === "not_running") {
    push({ priority: "high", action: "Read the state transition reason", why: "instance is not running", command: `aws ec2 describe-instances --instance-ids ${id} --query 'Reservations[].Instances[].[State.Name,StateReason.Message,StateTransitionReason]' ${r}`, api_call: "ec2:DescribeInstances", mutating: false });
  }
  if (acts.length === 0) {
    push({ priority: "info", action: "No action required — re-run on the next alert to compare against this baseline", why: "healthy; memory now holds a baseline for deltas", command: `aws ec2 describe-instance-status --instance-ids ${id} --include-all-instances ${r}`, api_call: "ec2:DescribeInstanceStatus", mutating: false });
  }
  return acts.map((a, i) => ({ ...a, rank: i + 1 }));
}

export function buildImpact(c: Classification, id: string, inst: Instance | undefined, status: InstanceStatus | null | undefined, asg: string | null, onset: Onset, alerting: number, costPerHour: number | undefined): Impact {
  const volumes = (inst?.BlockDeviceMappings ?? []).map((b) => b.Ebs?.VolumeId).filter((v): v is string => !!v);
  const enis = (inst?.NetworkInterfaces ?? []).map((n) => n.NetworkInterfaceId).filter((v): v is string => !!v);
  const deadline = (status?.Events ?? []).map((e) => (e.NotBefore ? new Date(e.NotBefore).toISOString() : null)).filter((x): x is string => !!x).sort()[0];
  const down = c.verdict === "impaired" || c.verdict === "not_running";
  const hours = onset.duration_minutes !== null ? onset.duration_minutes / 60 : null;
  const cost = down && costPerHour !== undefined && hours !== null ? Math.round(costPerHour * hours * 100) / 100 : null;
  const affected = [id, ...volumes, ...enis, ...(asg ? [`asg:${asg}`] : [])];
  return {
    summary:
      c.verdict === "healthy"
        ? `${id} healthy; nothing affected`
        : `${id} ${c.verdict} (${c.rootCause}); ${volumes.length} volume(s), ${enis.length} ENI(s)${asg ? `, ASG ${asg}` : ""}${inst?.PublicIpAddress ? ", public endpoint" : ""}${alerting ? `, ${alerting} Datadog monitor(s) alerting` : ""}`,
    affected_count: c.verdict === "healthy" ? 0 : affected.length,
    affected_resources: c.verdict === "healthy" ? [] : affected,
    blast_radius: {
      instance_type: inst?.InstanceType ?? "unknown",
      asg: asg ?? "none",
      volumes: volumes.length,
      enis: enis.length,
      public_endpoint: !!inst?.PublicIpAddress,
      alerting_monitors: alerting,
      scheduled_event_deadline: deadline ?? "none",
      downtime_minutes: down && onset.duration_minutes !== null ? onset.duration_minutes : 0,
    },
    estimated_cost_usd: cost,
    cost_model:
      costPerHour !== undefined
        ? { name: "downtime_rate", assumptions: ["downtime_cost_per_hour_usd is caller-supplied, not measured", "duration = detected onset → now (or last breach)", "only counted when verdict is impaired or not_running"], parameters: { downtime_cost_per_hour_usd: costPerHour, downtime_hours: hours ?? 0 } }
        : null,
  };
}
