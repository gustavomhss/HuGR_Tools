// Tool metadata — name, description, schemas, permissions, env, protocol fields.
// One file per tool — feeds ToolModule.name + .description.
import { z } from "zod";
import { hugrEnvelopeSchema } from "@hugr-datadog/shared/protocol";
import { InstanceHealthTriageInput } from "./schema.js";

const cause = z.enum(["not_running", "hardware_system", "scheduled_retirement", "guest_os", "ebs_storage", "cpu_credit_exhaustion", "resource_saturation", "network", "none"]);

export const TriageFindingsSchema = z.object({
  instance: z.object({ id: z.string(), type: z.string().nullable(), state: z.string().nullable(), state_reason: z.string().nullable(), az: z.string().nullable(), launch_time: z.string().nullable(), burstable: z.boolean() }),
  root_cause: cause,
  causes: z.array(z.object({ cause, score: z.number(), sources: z.array(z.string()), evidence: z.array(z.string()) })),
  status_checks: z.object({ system: z.string(), instance: z.string(), ebs: z.string(), details: z.array(z.string()) }),
  scheduled_events: z.array(z.object({ code: z.string(), not_before: z.string().nullable(), description: z.string() })),
  metrics: z.record(z.string(), z.number().nullable()),
  datadog: z.object({ monitors_alerting: z.array(z.string()), events_in_window: z.number(), agent_reporting: z.boolean().nullable() }),
});

export const meta = {
  name: "aws_ec2_instance_health_triage" as const,
  description: `Composite EC2 health triage (HuGR protocol). Joins EC2 status checks + scheduled events, CloudWatch metrics (CPU, StatusCheckFailed_*, network, EBS balance, CPU credits) and optional Datadog host metrics/monitors/events on instance-id, then classifies the root cause (hardware/system, guest OS, CPU credit exhaustion, saturation, EBS, network, scheduled retirement) with a health score, confidence, onset timestamp, memory deltas, impact and ranked next actions with exact commands. Degrades gracefully when CloudWatch or Datadog is unavailable. Read-only.`,
  inputSchema: InstanceHealthTriageInput,
  outputSchema: hugrEnvelopeSchema(TriageFindingsSchema),
  requiredPermissions: ["ec2:DescribeInstances", "ec2:DescribeInstanceStatus", "cloudwatch:GetMetricData"],
  optionalPermissions: [],
  /** Provider credentials arrive as BYOK request headers (see src/server.ts), never from worker env. */
  requiredHeaders: ["AWS-ACCESS-KEY-ID", "AWS-SECRET-ACCESS-KEY", "AWS-REGION"],
  optionalHeaders: ["AWS-SESSION-TOKEN", "DD-API-KEY", "DD-APPLICATION-KEY", "DD-SITE"],
  envVars: {
    HUGR_MEMORY_KV: "optional KV binding for cross-run memory (default: in-process store)",
    HUGR_AWS_RETRY_ATTEMPTS: "optional, default 3",
    HUGR_AWS_RETRY_BASE_MS: "optional, default 250",
  },
  datadogEndpoints: ["GET /api/v1/query", "GET /api/v1/monitor", "GET /api/v1/events"],
  protocol: { version: "hugr/1", fields: ["decision", "onset", "join", "memory", "impact", "next_actions", "degraded", "skill"], joinKeys: ["InstanceId (EC2 ↔ CloudWatch dimension)", "instance-id:<id> tag (EC2 ↔ Datadog)"] },
  skillPath: "SKILL.md",
  dagPath: "DAG.md",
};
