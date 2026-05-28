import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsSecurityExtProvider } from "./adapter/client.js";

import { tool as t_detective_finding_groups } from "./tools/tl_detective_finding_groups/index.js";
import { tool as t_detective_graph_investigation } from "./tools/tl_detective_graph_investigation/index.js";
import { tool as t_firewall_manager_policy_audit } from "./tools/tl_firewall_manager_policy_audit/index.js";
import { tool as t_macie_bucket_inventory } from "./tools/tl_macie_bucket_inventory/index.js";
import { tool as t_macie_finding_summary } from "./tools/tl_macie_finding_summary/index.js";
import { tool as t_macie_sensitive_data_scan } from "./tools/tl_macie_sensitive_data_scan/index.js";
import { tool as t_sso_account_assignment_review } from "./tools/tl_sso_account_assignment_review/index.js";
import { tool as t_sso_permission_set_audit } from "./tools/tl_sso_permission_set_audit/index.js";

export const tools: ToolModule<unknown, AwsSecurityExtProvider>[] = [
  t_detective_finding_groups,
  t_detective_graph_investigation,
  t_firewall_manager_policy_audit,
  t_macie_bucket_inventory,
  t_macie_finding_summary,
  t_macie_sensitive_data_scan,
  t_sso_account_assignment_review,
  t_sso_permission_set_audit,
];

export const toolByName: Record<string, ToolModule<unknown, AwsSecurityExtProvider>> = Object.fromEntries(
  tools.map((t) => [t.name, t]),
);
