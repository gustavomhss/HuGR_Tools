import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsBackupProvider } from "./adapter/client.js";

import { tool as t_backup_job_status } from "./tools/tl_backup_job_status/index.js";
import { tool as t_backup_plan_compliance } from "./tools/tl_backup_plan_compliance/index.js";
import { tool as t_backup_vault_inventory } from "./tools/tl_backup_vault_inventory/index.js";
import { tool as t_fsx_filesystem_health } from "./tools/tl_fsx_filesystem_health/index.js";
import { tool as t_glacier_vault_inventory } from "./tools/tl_glacier_vault_inventory/index.js";
import { tool as t_recovery_point_audit } from "./tools/tl_recovery_point_audit/index.js";

export const tools: ToolModule<unknown, AwsBackupProvider>[] = [
  t_backup_job_status,
  t_backup_plan_compliance,
  t_backup_vault_inventory,
  t_fsx_filesystem_health,
  t_glacier_vault_inventory,
  t_recovery_point_audit,
];

export const toolByName: Record<string, ToolModule<unknown, AwsBackupProvider>> = Object.fromEntries(
  tools.map((t) => [t.name, t]),
);
