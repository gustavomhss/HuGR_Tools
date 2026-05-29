import { z } from "zod";
import type { ToolModule } from "@hugr/kernel/tool";
import type { DatadogClient } from "./adapter/client.js";

import { downtimeDetailHandler } from "./tools/downtimeDetail.js";
import { downtimeListHandler } from "./tools/downtimeList.js";
import { monitorConfigPoliciesHandler } from "./tools/monitorConfigPolicies.js";
import { monitorDeletabilityHandler } from "./tools/monitorDeletability.js";
import { monitorDetailHandler } from "./tools/monitorDetail.js";
import { monitorDowntimesHandler } from "./tools/monitorDowntimes.js";
import { monitorGroupsHandler } from "./tools/monitorGroups.js";
import { monitorListHandler } from "./tools/monitorList.js";
import { monitorNotificationRulesHandler } from "./tools/monitorNotificationRules.js";
import { monitorTemplatesHandler } from "./tools/monitorTemplates.js";
import { sloCorrectionsHandler } from "./tools/sloCorrections.js";
import { sloDeletabilityHandler } from "./tools/sloDeletability.js";
import { sloDetailHandler } from "./tools/sloDetail.js";
import { sloHistoryHandler } from "./tools/sloHistory.js";
import { sloListHandler } from "./tools/sloList.js";
import { sloReportHandler } from "./tools/sloReport.js";

// Common fields
const detailField = z.enum(["concise", "detailed"]).default("concise");

// --- FREE TOOLS ---

export const MonitorListInput = z.object({
  query: z.string().optional(),
  tags: z.string().optional(),
  page: z.number().int().optional(),
  limit: z.number().int().min(1).max(100).default(30),
  detail: detailField,
});

export const MonitorDetailInput = z.object({
  monitor_id: z.number().int(),
  detail: detailField,
});

export const MonitorGroupsInput = z.object({
  query: z.string().min(1),
  limit: z.number().int().min(1).max(50).default(10),
  detail: detailField,
});

export const SloListInput = z.object({
  query: z.string().optional(),
  tags_query: z.string().optional(),
  limit: z.number().int().min(1).max(100).default(20),
  detail: detailField,
});

// --- PRO TOOLS ---

export const MonitorNotificationRulesInput = z.object({
  detail: detailField,
});

export const MonitorConfigPoliciesInput = z.object({
  detail: detailField,
});

export const MonitorTemplatesInput = z.object({
  detail: detailField,
});

export const MonitorDeletabilityInput = z.object({
  monitor_ids: z.array(z.number().int()).min(1).max(20),
  detail: detailField,
});

export const DowntimeListInput = z.object({
  current_only: z.boolean().default(true),
  detail: detailField,
});

export const DowntimeDetailInput = z.object({
  downtime_id: z.string().min(1),
  detail: detailField,
});

export const MonitorDowntimesInput = z.object({
  monitor_id: z.number().int(),
  detail: detailField,
});

export const SloDetailInput = z.object({
  slo_id: z.string().min(1),
  timeframe: z.enum(["7d", "30d", "90d"]).default("30d"),
  detail: detailField,
});

export const SloHistoryInput = z.object({
  slo_id: z.string().min(1),
  timeframe: z.enum(["7d", "30d", "90d"]).default("30d"),
  detail: detailField,
});

export const SloReportInput = z.object({
  report_id: z.string().min(1),
  detail: detailField,
});

export const SloCorrectionsInput = z.object({
  slo_id: z.string().min(1),
  detail: detailField,
});

export const SloDeletabilityInput = z.object({
  slo_ids: z.array(z.string()).min(1).max(20),
  detail: detailField,
});

// --- Schema map (exported for tests) ---

export const TOOL_SCHEMAS = {
  monitor_list: MonitorListInput,
  monitor_detail: MonitorDetailInput,
  monitor_groups: MonitorGroupsInput,
  slo_list: SloListInput,
  monitor_notification_rules: MonitorNotificationRulesInput,
  monitor_config_policies: MonitorConfigPoliciesInput,
  monitor_templates: MonitorTemplatesInput,
  monitor_deletability: MonitorDeletabilityInput,
  downtime_list: DowntimeListInput,
  downtime_detail: DowntimeDetailInput,
  monitor_downtimes: MonitorDowntimesInput,
  slo_detail: SloDetailInput,
  slo_history: SloHistoryInput,
  slo_report: SloReportInput,
  slo_corrections: SloCorrectionsInput,
  slo_deletability: SloDeletabilityInput,
} as const;

export type ToolName = keyof typeof TOOL_SCHEMAS;

// Inferred param types
export type MonitorListParams = z.infer<typeof MonitorListInput>;
export type MonitorDetailParams = z.infer<typeof MonitorDetailInput>;
export type MonitorGroupsParams = z.infer<typeof MonitorGroupsInput>;
export type SloListParams = z.infer<typeof SloListInput>;
export type MonitorNotificationRulesParams = z.infer<typeof MonitorNotificationRulesInput>;
export type MonitorConfigPoliciesParams = z.infer<typeof MonitorConfigPoliciesInput>;
export type MonitorTemplatesParams = z.infer<typeof MonitorTemplatesInput>;
export type MonitorDeletabilityParams = z.infer<typeof MonitorDeletabilityInput>;
export type DowntimeListParams = z.infer<typeof DowntimeListInput>;
export type DowntimeDetailParams = z.infer<typeof DowntimeDetailInput>;
export type MonitorDowntimesParams = z.infer<typeof MonitorDowntimesInput>;
export type SloDetailParams = z.infer<typeof SloDetailInput>;
export type SloHistoryParams = z.infer<typeof SloHistoryInput>;
export type SloReportParams = z.infer<typeof SloReportInput>;
export type SloCorrectionsParams = z.infer<typeof SloCorrectionsInput>;
export type SloDeletabilityParams = z.infer<typeof SloDeletabilityInput>;

export const tools: ToolModule<unknown, DatadogClient>[] = [
  {
    name: "downtime_detail",
    description: `Retrieve full details for a specific Datadog downtime by downtime ID string. Returns YAML with scope, message, schedule (start/end times), monitor_tags, status (active/scheduled/canceled/ended), and creator information. Use this tool to inspect the complete configuration of a maintenance window including which monitors are affected, the muting schedule, and notification settings. PRO tier required. YAML format preserves the schedule structure and monitor tag selectors. Hints include the downtime scope and computed duration in hours.`,
    schema: DowntimeDetailInput,
    premium: true,
    handler: downtimeDetailHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "downtime_list",
    description: `List Datadog downtimes (maintenance windows) with optional filter for current-only. Returns CSV with id, scope, message, start, end, active status, and creator columns. Downtimes mute monitor notifications during planned maintenance periods. The current_only parameter (default true) filters to active and scheduled downtimes. Use this tool to audit active maintenance windows, verify downtime schedules, and identify monitors that are currently muted. PRO tier required. Hints include total downtime count and number currently active.`,
    schema: DowntimeListInput,
    premium: true,
    handler: downtimeListHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "monitor_config_policies",
    description: `List all monitor configuration policies active in your Datadog organization. Returns CSV with id, policy_type, tag_key, tag_value, and policy columns. Configuration policies enforce organizational standards on monitors — for example, requiring specific tags or notification channels. Use this tool to audit policy enforcement, verify compliance with organizational monitoring standards, and understand which constraints apply to monitor creation and modification. PRO tier required. Returns org-wide policy configuration data. Hints include total active policy count.`,
    schema: MonitorConfigPoliciesInput,
    premium: true,
    handler: monitorConfigPoliciesHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "monitor_deletability",
    description: `Check whether specific monitors can be safely deleted by verifying dependencies. Accepts an array of monitor IDs (1-20) and returns CSV with monitor_id, can_delete (true/false), and blocking_reason columns. A monitor may be blocked from deletion if it is referenced by SLOs, composite monitors, or other dependencies. Use this tool before attempting to clean up monitors to avoid breaking dependent configurations. PRO tier required. Hints include count of deletable versus blocked monitors. Essential for safe monitor lifecycle management.`,
    schema: MonitorDeletabilityInput,
    premium: true,
    handler: monitorDeletabilityHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "monitor_detail",
    description: `Retrieve full configuration details for a specific Datadog monitor by numeric monitor ID. Returns YAML with name, type, query, message template, thresholds, tags, options, overall_state, created and modified timestamps, and creator email. Use this tool to inspect a monitor's complete definition including notification recipients, escalation logic, and evaluation window before making operational decisions. FREE tier — no subscription required. Useful for incident response, monitor audits, and understanding alerting behavior. YAML format preserves structure for complex multi-threshold and composite monitors.`,
    schema: MonitorDetailInput,
    handler: monitorDetailHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "monitor_downtimes",
    description: `List all downtimes affecting a specific monitor by numeric monitor ID. Returns CSV with downtime_id, scope, start, end, and active status columns. Shows both currently active and historically scheduled downtimes for the given monitor. Use this tool during incident triage to check whether a monitor's notifications are muted by an active maintenance window, or to audit the downtime history for a specific monitor. PRO tier required. Hints include total downtime count for the specified monitor.`,
    schema: MonitorDowntimesInput,
    premium: true,
    handler: monitorDowntimesHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "monitor_groups",
    description: `Search monitor group status by query filter. Returns CSV with monitor_id, monitor_name, group identifier, status (ok/alert/warn), and last_triggered_ts columns. Monitor groups represent the group-by dimensions in multi-alert monitors — for example, a monitor grouped by host will have one group per host. Enables drilling into which specific group instances are in alert versus ok state. Supports pagination via limit parameter (default 10, max 50). FREE tier — no subscription required. Hints include total group count and number of groups in alert state.`,
    schema: MonitorGroupsInput,
    handler: monitorGroupsHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "monitor_list",
    description: `Search and list Datadog monitors by query string or tags. Returns CSV with id, name, type, status (ok/alert/warn/no data), tags, creator email, and modified timestamp columns. Query syntax follows Datadog monitor search: "name:api" (by name), "type:metric" (by type), "tag:env:prod" (by tag). Supports pagination via page and limit parameters (default 30, max 100). Use this tool as the primary entry point for monitor discovery and auditing. FREE tier — no subscription required. Hints include total count and status breakdown across all matching monitors.`,
    schema: MonitorListInput,
    handler: monitorListHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "monitor_notification_rules",
    description: `List all monitor notification rules configured in your Datadog organization. Returns CSV with id, name, filter, recipients, and created columns. Notification rules define automated notification routing — which teams or channels receive alerts based on monitor attributes like tags or type. Use this tool to audit notification routing, verify that critical monitors reach the right responders, and identify gaps in alert coverage. PRO tier required. Returns org-wide notification rule configuration. Hints include total rule count.`,
    schema: MonitorNotificationRulesInput,
    premium: true,
    handler: monitorNotificationRulesHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "monitor_templates",
    description: `List all monitor templates available in your Datadog organization. Returns CSV with id, name, type, created_by, and created_at columns. Monitor templates provide pre-configured monitor definitions that teams can use as starting points for creating new monitors with consistent settings. Use this tool to discover available templates, audit template usage, and identify opportunities for standardizing monitoring practices across teams. PRO tier required. Returns org-wide template catalog. Hints include total template count and breakdown by monitor type.`,
    schema: MonitorTemplatesInput,
    premium: true,
    handler: monitorTemplatesHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "slo_corrections",
    description: `List all status corrections applied to a specific SLO. Returns CSV with id, category (planned_maintenance/other/scheduled_maintenance/deployment), description, start, end, duration_s, and created_by columns. SLO corrections exclude specific time periods from SLI calculations — for example, excluding a planned maintenance window from availability metrics. Use this tool to audit correction history and understand their impact on reported SLO compliance. PRO tier required. Hints include correction count and total correction time in hours.`,
    schema: SloCorrectionsInput,
    premium: true,
    handler: sloCorrectionsHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "slo_deletability",
    description: `Check whether specific SLOs can be safely deleted by verifying dependencies. Accepts an array of SLO ID strings (1-20) and returns CSV with slo_id, can_delete (true/false), and blocking_reason columns. An SLO may be blocked from deletion if it is referenced by dashboards, notebooks, or other configurations. Use this tool before attempting to remove SLOs to avoid breaking dependent resources. PRO tier required. Hints include count of deletable versus blocked SLOs. Essential for safe SLO lifecycle management and organizational cleanup operations.`,
    schema: SloDeletabilityInput,
    premium: true,
    handler: sloDeletabilityHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "slo_detail",
    description: `Retrieve detailed information about a specific SLO including current status metrics. Combines data from getSLO and getSLOStatus APIs. Returns YAML with name, type, description, thresholds, target_pct, current_pct, error_budget_remaining, timeframe, tags, and monitor_ids. Use this tool for deep SLO inspection including error budget consumption and threshold configuration. PRO tier required. Supports timeframe selection (7d/30d/90d, default 30d) for status computation. Hints include current SLO status and remaining error budget percentage.`,
    schema: SloDetailInput,
    premium: true,
    handler: sloDetailHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "slo_history",
    description: `Retrieve historical SLO performance data over a specified timeframe. Returns YAML with overall SLI value and target, per-group breakdowns with individual SLI values, and timestamp boundaries. Uses the getSLOHistory API with configurable timeframe (7d/30d/90d, default 30d). Use this tool to analyze SLO performance trends, identify periods of degradation, and compare group-level compliance against targets. PRO tier required. Hints include the timeframe queried and the minimum SLI value observed across all groups during the period.`,
    schema: SloHistoryInput,
    premium: true,
    handler: sloHistoryHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "slo_list",
    description: `Search and list Datadog Service Level Objectives with optional query and tag filters. Returns CSV with id, name, type (metric/monitor/time_slice), target_pct, current_pct, status, and tags columns. Supports pagination via the limit parameter (default 20, max 100). Use this tool to get an overview of SLO compliance across your organization. FREE tier — no subscription required. Hints include total SLO count and number of SLOs currently breaching their target threshold. Filter by tags_query to scope results to specific services or environments.`,
    schema: SloListInput,
    handler: sloListHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "slo_report",
    description: `Check the status of a pre-existing SLO report by report ID. SLO reports are created via the Datadog UI or API — this tool only reads existing reports, never creates them. Returns YAML with report_id, status (in_progress/completed/failed), created_at, and associated SLO details. The SLO Report API is in private beta and may return 403 or 404 on some Datadog sites. PRO tier required. Use this tool to check report generation progress after requesting a report through other channels. Hints include report status and creation guidance.`,
    schema: SloReportInput,
    premium: true,
    handler: sloReportHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
];

export const toolByName: Record<string, ToolModule<unknown, DatadogClient>> = Object.fromEntries(
  tools.map((t) => [t.name, t]),
);
