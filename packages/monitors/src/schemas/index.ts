// Monitors Server — 16 Zod schemas
// All input validation for monitor, downtime, and SLO tools

import { z } from "zod";

// Common fields
const detailField = z.enum(["concise", "detailed"]).default("concise");

// --- FREE TOOLS ---

const MonitorListInput = z.object({
  query: z.string().optional(),
  tags: z.string().optional(),
  page: z.number().int().optional(),
  limit: z.number().int().min(1).max(100).default(30),
  detail: detailField,
});

const MonitorDetailInput = z.object({
  monitor_id: z.number().int(),
  detail: detailField,
});

const MonitorGroupsInput = z.object({
  query: z.string().min(1),
  limit: z.number().int().min(1).max(50).default(10),
  detail: detailField,
});

const SloListInput = z.object({
  query: z.string().optional(),
  tags_query: z.string().optional(),
  limit: z.number().int().min(1).max(100).default(20),
  detail: detailField,
});

// --- PRO TOOLS ---

const MonitorNotificationRulesInput = z.object({
  detail: detailField,
});

const MonitorConfigPoliciesInput = z.object({
  detail: detailField,
});

const MonitorTemplatesInput = z.object({
  detail: detailField,
});

const MonitorDeletabilityInput = z.object({
  monitor_ids: z.array(z.number().int()).min(1).max(20),
  detail: detailField,
});

const DowntimeListInput = z.object({
  current_only: z.boolean().default(true),
  detail: detailField,
});

const DowntimeDetailInput = z.object({
  downtime_id: z.string().min(1),
  detail: detailField,
});

const MonitorDowntimesInput = z.object({
  monitor_id: z.number().int(),
  detail: detailField,
});

const SloDetailInput = z.object({
  slo_id: z.string().min(1),
  timeframe: z.enum(["7d", "30d", "90d"]).default("30d"),
  detail: detailField,
});

const SloHistoryInput = z.object({
  slo_id: z.string().min(1),
  timeframe: z.enum(["7d", "30d", "90d"]).default("30d"),
  detail: detailField,
});

const SloReportInput = z.object({
  report_id: z.string().min(1),
  detail: detailField,
});

const SloCorrectionsInput = z.object({
  slo_id: z.string().min(1),
  detail: detailField,
});

const SloDeletabilityInput = z.object({
  slo_ids: z.array(z.string()).min(1).max(20),
  detail: detailField,
});

// --- Schema Registry ---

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
