import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { EC2Provider } from "../../adapter/client.js";
import type { InstanceHealthTriageParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  DescribeInstancesCommand,
  DescribeInstanceStatusCommand,
  DescribeVolumesCommand,
  DescribeSecurityGroupsCommand,
  type Filter,
} from "@aws-sdk/client-ec2";

export const instanceHealthTriageHandler = async (
  rawParams: InstanceHealthTriageParams,
  ctx: ToolContext<EC2Provider>,
): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "instance_id");
  const params = rawParams;

  const instId = params.instance_id;

  const [rInst, rStatus] = await Promise.allSettled([
    ctx.provider.ec2.send(new DescribeInstancesCommand({ InstanceIds: [instId] })),
    ctx.provider.ec2.send(new DescribeInstanceStatusCommand({ InstanceIds: [instId], IncludeAllInstances: true })),
  ]);

  if (rInst.status === "rejected") {
    const err = rInst.reason as Error;
    if (err.message?.includes("InvalidInstanceID") || err.message?.includes("does not exist")) {
      throw noDataError(instId, "EC2 instances");
    }
    throw err;
  }

  const instances = (rInst.value.Reservations ?? []).flatMap(r => r.Instances ?? []);
  if (instances.length === 0) {
    throw noDataError(instId, "EC2 instances");
  }

  const inst = instances[0]!;
  const statusInfo = rStatus.status === "fulfilled"
    ? (rStatus.value.InstanceStatuses ?? [])[0]
    : null;

  // Fetch volumes and security groups in parallel
  const volumeIds = (inst.BlockDeviceMappings ?? [])
    .map(b => b.Ebs?.VolumeId)
    .filter((v): v is string => !!v);
  const sgIds = (inst.SecurityGroups ?? [])
    .map(sg => sg.GroupId)
    .filter((id): id is string => !!id);

  const [rVolumes, rSgs] = await Promise.allSettled([
    volumeIds.length > 0
      ? ctx.provider.ec2.send(new DescribeVolumesCommand({ VolumeIds: volumeIds }))
      : Promise.resolve({ Volumes: [] }),
    sgIds.length > 0
      ? ctx.provider.ec2.send(new DescribeSecurityGroupsCommand({ GroupIds: sgIds }))
      : Promise.resolve({ SecurityGroups: [] }),
  ]);

  const volumes = rVolumes.status === "fulfilled" ? (rVolumes.value.Volumes ?? []) : [];
  const sgs = rSgs.status === "fulfilled" ? (rSgs.value.SecurityGroups ?? []) : [];

  const nameTag = inst.Tags?.find(t => t.Key === "Name");
  const safeName = sanitizeForOutput(nameTag?.Value ?? instId);
  const safeType = sanitizeForOutput(inst.InstanceType ?? "unknown");
  const state = sanitizeForOutput(inst.State?.Name ?? "unknown");

  const sections: string[] = [];

  // Instance summary
  sections.push(`## Instance: ${safeName} (${sanitizeForOutput(instId)})`);
  sections.push(`Type: ${safeType} | State: ${state}`);
  sections.push(`AZ: ${sanitizeForOutput(inst.Placement?.AvailabilityZone ?? "")}`);
  sections.push(`Private IP: ${sanitizeForOutput(inst.PrivateIpAddress ?? "-")} | Public IP: ${sanitizeForOutput(inst.PublicIpAddress ?? "-")}`);
  sections.push(`VPC: ${sanitizeForOutput(inst.VpcId ?? "-")} | Subnet: ${sanitizeForOutput(inst.SubnetId ?? "-")}`);
  sections.push(`Launch: ${sanitizeForOutput(inst.LaunchTime?.toISOString() ?? "")}`);
  if (inst.IamInstanceProfile) {
    sections.push(`IAM Profile: ${sanitizeForOutput(inst.IamInstanceProfile.Arn ?? "")}`);
  }

  // Status checks
  sections.push("");
  sections.push("## Status Checks");
  if (statusInfo) {
    const sysStatus = statusInfo.SystemStatus?.Status ?? "unknown";
    const instStatus = statusInfo.InstanceStatus?.Status ?? "unknown";
    sections.push(`System: ${sanitizeForOutput(sysStatus)}`);
    sections.push(`Instance: ${sanitizeForOutput(instStatus)}`);

    const sysDetails = statusInfo.SystemStatus?.Details ?? [];
    for (const d of sysDetails) {
      if (d.Status !== "passed") {
        sections.push(`  ISSUE: ${sanitizeForOutput(d.Name ?? "")} = ${sanitizeForOutput(d.Status ?? "")}`);
      }
    }
    const instDetails = statusInfo.InstanceStatus?.Details ?? [];
    for (const d of instDetails) {
      if (d.Status !== "passed") {
        sections.push(`  ISSUE: ${sanitizeForOutput(d.Name ?? "")} = ${sanitizeForOutput(d.Status ?? "")}`);
      }
    }
  } else {
    sections.push("Status data unavailable");
  }

  // Volumes
  sections.push("");
  sections.push(`## Volumes (${volumes.length})`);
  for (const vol of volumes) {
    const volState = sanitizeForOutput(vol.State ?? "");
    const size = vol.Size ?? 0;
    const volType = sanitizeForOutput(vol.VolumeType ?? "");
    const iops = vol.Iops ?? 0;
    const encrypted = vol.Encrypted ? "encrypted" : "UNENCRYPTED";
    sections.push(`  ${sanitizeForOutput(vol.VolumeId ?? "")} | ${size}GB ${volType} | ${volState} | ${iops} IOPS | ${encrypted}`);
  }

  // Security groups
  sections.push("");
  sections.push(`## Security Groups (${sgs.length})`);
  for (const sg of sgs) {
    sections.push(`  ${sanitizeForOutput(sg.GroupId ?? "")} (${sanitizeForOutput(sg.GroupName ?? "")})`);
    const ingressCount = sg.IpPermissions?.length ?? 0;
    const egressCount = sg.IpPermissionsEgress?.length ?? 0;
    sections.push(`    Ingress rules: ${ingressCount} | Egress rules: ${egressCount}`);

    // Flag overly permissive rules
    for (const rule of sg.IpPermissions ?? []) {
      for (const range of rule.IpRanges ?? []) {
        if (range.CidrIp === "0.0.0.0/0") {
          const port = rule.FromPort === rule.ToPort ? `${rule.FromPort}` : `${rule.FromPort}-${rule.ToPort}`;
          sections.push(`    WARNING: Open to 0.0.0.0/0 on port ${port}`);
        }
      }
    }
  }

  // Health assessment
  sections.push("");
  sections.push("## Health Assessment");
  const findings: string[] = [];

  if (state !== "running") {
    findings.push(`Instance state is ${state}`);
  }
  if (statusInfo?.SystemStatus?.Status !== "ok") {
    findings.push("System status check not ok");
  }
  if (statusInfo?.InstanceStatus?.Status !== "ok") {
    findings.push("Instance status check not ok");
  }
  for (const vol of volumes) {
    if (!vol.Encrypted) findings.push(`Volume ${sanitizeForOutput(vol.VolumeId ?? "")} is UNENCRYPTED`);
  }
  for (const sg of sgs) {
    for (const rule of sg.IpPermissions ?? []) {
      for (const range of rule.IpRanges ?? []) {
        if (range.CidrIp === "0.0.0.0/0" && (rule.FromPort === 22 || rule.FromPort === 3389)) {
          findings.push(`SG ${sanitizeForOutput(sg.GroupId ?? "")} allows SSH/RDP from 0.0.0.0/0`);
        }
      }
    }
  }

  if (findings.length === 0) {
    sections.push("Status: HEALTHY");
  } else {
    sections.push(`Status: ${findings.length} finding(s)`);
    for (const f of findings) sections.push(`  - ${f}`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  const hints: string[] = [
    "Use tl_security_group_audit for a full security group analysis",
    "Use tl_ebs_volume_health for detailed volume health across all instances",
    ...(findings.length > 0 ? [`${findings.length} health finding(s) detected — review the Health Assessment section`] : []),
    ...(state === "stopped" ? ["Instance is stopped — check if intentional or if it crashed"] : []),
  ];

  return { content: trimmed, hints };
};
