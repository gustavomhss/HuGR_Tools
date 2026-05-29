import type { ToolModule } from "@hugr/kernel/tool";
import type { RDSProvider } from "./adapter/client.js";

import { tool as t_db_backup_compliance } from "./tools/tl_db_backup_compliance/index.js";
import { tool as t_db_cluster_topology } from "./tools/tl_db_cluster_topology/index.js";
import { tool as t_db_cost_optimizer } from "./tools/tl_db_cost_optimizer/index.js";
import { tool as t_db_event_log } from "./tools/tl_db_event_log/index.js";
import { tool as t_db_instance_health } from "./tools/tl_db_instance_health/index.js";
import { tool as t_db_instance_list } from "./tools/tl_db_instance_list/index.js";
import { tool as t_db_log_files } from "./tools/tl_db_log_files/index.js";
import { tool as t_db_maintenance_forecast } from "./tools/tl_db_maintenance_forecast/index.js";
import { tool as t_db_parameter_groups } from "./tools/tl_db_parameter_groups/index.js";
import { tool as t_db_security_audit } from "./tools/tl_db_security_audit/index.js";
import { tool as t_db_snapshot_inventory } from "./tools/tl_db_snapshot_inventory/index.js";
import { tool as t_db_subnet_groups } from "./tools/tl_db_subnet_groups/index.js";

export const tools: ToolModule<unknown, RDSProvider>[] = [
  t_db_backup_compliance,
  t_db_cluster_topology,
  t_db_cost_optimizer,
  t_db_event_log,
  t_db_instance_health,
  t_db_instance_list,
  t_db_log_files,
  t_db_maintenance_forecast,
  t_db_parameter_groups,
  t_db_security_audit,
  t_db_snapshot_inventory,
  t_db_subnet_groups,
];

export const toolByName: Record<string, ToolModule<unknown, RDSProvider>> = Object.fromEntries(
  tools.map((t) => [t.name, t])
);
