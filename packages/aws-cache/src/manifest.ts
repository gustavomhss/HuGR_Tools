import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCacheProvider } from "./adapter/client.js";

import { tool as t_cache_cluster_health } from "./tools/tl_cache_cluster_health/index.js";
import { tool as t_cache_parameter_audit } from "./tools/tl_cache_parameter_audit/index.js";
import { tool as t_cache_security_review } from "./tools/tl_cache_security_review/index.js";
import { tool as t_redshift_cluster_status } from "./tools/tl_redshift_cluster_status/index.js";
import { tool as t_redshift_query_performance } from "./tools/tl_redshift_query_performance/index.js";
import { tool as t_redshift_snapshot_compliance } from "./tools/tl_redshift_snapshot_compliance/index.js";

export const tools: ToolModule<unknown, AwsCacheProvider>[] = [
  t_cache_cluster_health,
  t_cache_parameter_audit,
  t_cache_security_review,
  t_redshift_cluster_status,
  t_redshift_query_performance,
  t_redshift_snapshot_compliance,
];

export const toolByName: Record<string, ToolModule<unknown, AwsCacheProvider>> = Object.fromEntries(
  tools.map((t) => [t.name, t]),
);
