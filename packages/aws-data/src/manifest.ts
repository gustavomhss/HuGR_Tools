import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDataProvider } from "./adapter/client.js";

import { tool as t_athena_data_catalog } from "./tools/tl_athena_data_catalog/index.js";
import { tool as t_athena_query_performance } from "./tools/tl_athena_query_performance/index.js";
import { tool as t_athena_workgroup_usage } from "./tools/tl_athena_workgroup_usage/index.js";
import { tool as t_emr_cluster_health } from "./tools/tl_emr_cluster_health/index.js";
import { tool as t_emr_instance_fleet_status } from "./tools/tl_emr_instance_fleet_status/index.js";
import { tool as t_emr_step_failure_triage } from "./tools/tl_emr_step_failure_triage/index.js";
import { tool as t_glue_catalog_audit } from "./tools/tl_glue_catalog_audit/index.js";
import { tool as t_glue_crawler_status } from "./tools/tl_glue_crawler_status/index.js";
import { tool as t_glue_etl_failure_triage } from "./tools/tl_glue_etl_failure_triage/index.js";
import { tool as t_glue_job_inventory } from "./tools/tl_glue_job_inventory/index.js";

export const tools: ToolModule<unknown, AwsDataProvider>[] = [
  t_athena_data_catalog,
  t_athena_query_performance,
  t_athena_workgroup_usage,
  t_emr_cluster_health,
  t_emr_instance_fleet_status,
  t_emr_step_failure_triage,
  t_glue_catalog_audit,
  t_glue_crawler_status,
  t_glue_etl_failure_triage,
  t_glue_job_inventory,
];

export const toolByName: Record<string, ToolModule<unknown, AwsDataProvider>> = Object.fromEntries(
  tools.map((t) => [t.name, t]),
);
