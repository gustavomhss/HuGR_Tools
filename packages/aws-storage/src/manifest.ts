import type { ToolModule } from "@hugr/kernel/tool";
import type { EFSProvider } from "./adapter/client.js";

import { tool as t_access_point_audit } from "./tools/tl_access_point_audit/index.js";
import { tool as t_filesystem_backup_compliance } from "./tools/tl_filesystem_backup_compliance/index.js";
import { tool as t_filesystem_inventory } from "./tools/tl_filesystem_inventory/index.js";
import { tool as t_filesystem_lifecycle_policy } from "./tools/tl_filesystem_lifecycle_policy/index.js";
import { tool as t_filesystem_throughput_mode } from "./tools/tl_filesystem_throughput_mode/index.js";
import { tool as t_mount_target_health } from "./tools/tl_mount_target_health/index.js";
import { tool as t_replication_status } from "./tools/tl_replication_status/index.js";

export const tools: ToolModule<unknown, EFSProvider>[] = [
  t_access_point_audit,
  t_filesystem_backup_compliance,
  t_filesystem_inventory,
  t_filesystem_lifecycle_policy,
  t_filesystem_throughput_mode,
  t_mount_target_health,
  t_replication_status,
];

export const toolByName: Record<string, ToolModule<unknown, EFSProvider>> = Object.fromEntries(
  tools.map((t) => [t.name, t])
);
