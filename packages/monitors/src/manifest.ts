import type { ToolModule } from "@hugr/kernel/tool";
import type { DatadogClient } from "./adapter/client.js";
import { TOOL_DESCRIPTIONS } from "./tools/descriptions.js";
import { TOOL_SCHEMAS } from "./schemas/index.js";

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

interface Entry {
  name: keyof typeof TOOL_SCHEMAS;
  handler: (rawParams: Record<string, unknown>, ctx: any) => Promise<any>;
}

const entries: Entry[] = [
  { name: "downtime_detail", handler: downtimeDetailHandler },
  { name: "downtime_list", handler: downtimeListHandler },
  { name: "monitor_config_policies", handler: monitorConfigPoliciesHandler },
  { name: "monitor_deletability", handler: monitorDeletabilityHandler },
  { name: "monitor_detail", handler: monitorDetailHandler },
  { name: "monitor_downtimes", handler: monitorDowntimesHandler },
  { name: "monitor_groups", handler: monitorGroupsHandler },
  { name: "monitor_list", handler: monitorListHandler },
  { name: "monitor_notification_rules", handler: monitorNotificationRulesHandler },
  { name: "monitor_templates", handler: monitorTemplatesHandler },
  { name: "slo_corrections", handler: sloCorrectionsHandler },
  { name: "slo_deletability", handler: sloDeletabilityHandler },
  { name: "slo_detail", handler: sloDetailHandler },
  { name: "slo_history", handler: sloHistoryHandler },
  { name: "slo_list", handler: sloListHandler },
  { name: "slo_report", handler: sloReportHandler },
];

export const tools: ToolModule<unknown, DatadogClient>[] = entries.map((e) => ({
  name: e.name,
  description: TOOL_DESCRIPTIONS[e.name],
  schema: TOOL_SCHEMAS[e.name] as any,
  handler: e.handler as ToolModule<unknown, DatadogClient>["handler"],
}));

export const toolByName: Record<string, ToolModule<unknown, DatadogClient>> = Object.fromEntries(
  tools.map((t) => [t.name, t]),
);
