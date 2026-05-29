import type { ToolModule } from "@hugr/kernel/tool";
import type { DynamoDBProvider } from "./adapter/client.js";

import { tool as t_backup_compliance_check } from "./tools/tl_backup_compliance_check/index.js";
import { tool as t_capacity_utilization_audit } from "./tools/tl_capacity_utilization_audit/index.js";
import { tool as t_contributor_insights_audit } from "./tools/tl_contributor_insights_audit/index.js";
import { tool as t_global_table_topology } from "./tools/tl_global_table_topology/index.js";
import { tool as t_kinesis_destination_check } from "./tools/tl_kinesis_destination_check/index.js";
import { tool as t_stream_status_check } from "./tools/tl_stream_status_check/index.js";
import { tool as t_table_cost_optimizer } from "./tools/tl_table_cost_optimizer/index.js";
import { tool as t_table_health_snapshot } from "./tools/tl_table_health_snapshot/index.js";
import { tool as t_table_list_overview } from "./tools/tl_table_list_overview/index.js";
import { tool as t_table_scaling_review } from "./tools/tl_table_scaling_review/index.js";
import { tool as t_table_schema_inspector } from "./tools/tl_table_schema_inspector/index.js";
import { tool as t_tag_compliance_check } from "./tools/tl_tag_compliance_check/index.js";
import { tool as t_ttl_configuration_audit } from "./tools/tl_ttl_configuration_audit/index.js";

export const tools: ToolModule<unknown, DynamoDBProvider>[] = [
  t_backup_compliance_check,
  t_capacity_utilization_audit,
  t_contributor_insights_audit,
  t_global_table_topology,
  t_kinesis_destination_check,
  t_stream_status_check,
  t_table_cost_optimizer,
  t_table_health_snapshot,
  t_table_list_overview,
  t_table_scaling_review,
  t_table_schema_inspector,
  t_tag_compliance_check,
  t_ttl_configuration_audit,
];

export const toolByName: Record<string, ToolModule<unknown, DynamoDBProvider>> = Object.fromEntries(
  tools.map((t) => [t.name, t])
);
