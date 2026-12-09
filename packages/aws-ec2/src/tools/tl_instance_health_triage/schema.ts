import { z } from "zod";

export const TriageThresholds = z.object({
  cpu_pct: z.number().min(1).max(100).optional().default(90).describe("CPUUtilization % considered saturated (default 90)"),
  cpu_credit_floor: z.number().min(0).max(5000).optional().default(5).describe("CPUCreditBalance below which a burstable instance is credit-exhausted (default 5)"),
  mem_usable_pct_floor: z.number().min(0).max(100).optional().default(10).describe("Datadog system.mem.pct_usable % floor (default 10)"),
  disk_used_pct: z.number().min(1).max(100).optional().default(90).describe("Datadog system.disk.in_use % ceiling (default 90)"),
  ebs_balance_pct_floor: z.number().min(0).max(100).optional().default(10).describe("EBSIOBalance% / EBSByteBalance% floor (default 10)"),
  min_consecutive: z.number().int().min(1).max(12).optional().default(2).describe("Consecutive breaching periods required for onset (default 2)"),
});

export const InstanceHealthTriageInput = z.object({
  instance_id: z.string().regex(/^i-[0-9a-f]{8,17}$/, "expected an EC2 instance id like i-0123456789abcdef0").describe("EC2 instance ID (e.g., i-0123456789abcdef0)"),
  lookback_minutes: z.number().int().min(15).max(10_080).optional().default(180).describe("Metric window in minutes (default 180, max 7 days)"),
  period_seconds: z.number().int().min(60).max(3_600).multipleOf(60).optional().default(300).describe("Metric period in seconds, multiple of 60 (default 300)"),
  include_datadog: z.boolean().optional().default(true).describe("Join Datadog metrics/monitors/events when DD credentials are present (default true)"),
  datadog_scope: z
    .string()
    .max(200)
    .regex(/^[A-Za-z0-9_.:\/-]+$/, "a single Datadog tag like host:web-1")
    .optional()
    .describe("Datadog tag used as the join key (default instance-id:<instance_id>)"),
  thresholds: TriageThresholds.optional().prefault({}),
  downtime_cost_per_hour_usd: z.number().min(0).max(10_000_000).optional().describe("Optional business cost of downtime per hour; enables the $ impact estimate"),
});

export type InstanceHealthTriageParams = z.input<typeof InstanceHealthTriageInput>;
export type InstanceHealthTriageResolved = z.output<typeof InstanceHealthTriageInput>;
export type Thresholds = z.output<typeof TriageThresholds>;
