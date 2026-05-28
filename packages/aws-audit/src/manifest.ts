import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsAuditProvider } from "./adapter/client.js";

import { tool as t_audit_trail_health } from "./tools/tl_audit_trail_health/index.js";
import { tool as t_compliance_dashboard } from "./tools/tl_compliance_dashboard/index.js";
import { tool as t_config_drift_detector } from "./tools/tl_config_drift_detector/index.js";
import { tool as t_config_recorder_status } from "./tools/tl_config_recorder_status/index.js";
import { tool as t_config_rule_detail } from "./tools/tl_config_rule_detail/index.js";
import { tool as t_config_rule_remediation } from "./tools/tl_config_rule_remediation/index.js";
import { tool as t_discovered_resources } from "./tools/tl_discovered_resources/index.js";
import { tool as t_non_compliant_resources } from "./tools/tl_non_compliant_resources/index.js";
import { tool as t_remediation_status } from "./tools/tl_remediation_status/index.js";
import { tool as t_resource_compliance_lookup } from "./tools/tl_resource_compliance_lookup/index.js";
import { tool as t_security_event_investigation } from "./tools/tl_security_event_investigation/index.js";
import { tool as t_trail_event_selectors } from "./tools/tl_trail_event_selectors/index.js";
import { tool as t_trail_list_overview } from "./tools/tl_trail_list_overview/index.js";

export const tools: ToolModule<unknown, AwsAuditProvider>[] = [
  t_audit_trail_health,
  t_compliance_dashboard,
  t_config_drift_detector,
  t_config_recorder_status,
  t_config_rule_detail,
  t_config_rule_remediation,
  t_discovered_resources,
  t_non_compliant_resources,
  t_remediation_status,
  t_resource_compliance_lookup,
  t_security_event_investigation,
  t_trail_event_selectors,
  t_trail_list_overview,
];

export const toolByName: Record<string, ToolModule<unknown, AwsAuditProvider>> = Object.fromEntries(
  tools.map((t) => [t.name, t]),
);
