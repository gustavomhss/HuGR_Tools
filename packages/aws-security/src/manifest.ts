import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "./adapter/client.js";

import { tool as t_encryption_key_audit } from "./tools/tl_encryption_key_audit/index.js";
import { tool as t_guardduty_detector_status } from "./tools/tl_guardduty_detector_status/index.js";
import { tool as t_guardduty_finding_details } from "./tools/tl_guardduty_finding_details/index.js";
import { tool as t_inspector_coverage_report } from "./tools/tl_inspector_coverage_report/index.js";
import { tool as t_inspector_finding_details } from "./tools/tl_inspector_finding_details/index.js";
import { tool as t_kms_key_inventory } from "./tools/tl_kms_key_inventory/index.js";
import { tool as t_kms_key_policy_analyzer } from "./tools/tl_kms_key_policy_analyzer/index.js";
import { tool as t_secrets_inventory } from "./tools/tl_secrets_inventory/index.js";
import { tool as t_secrets_policy_analyzer } from "./tools/tl_secrets_policy_analyzer/index.js";
import { tool as t_secrets_rotation_compliance } from "./tools/tl_secrets_rotation_compliance/index.js";
import { tool as t_security_findings_unified } from "./tools/tl_security_findings_unified/index.js";
import { tool as t_security_posture_score } from "./tools/tl_security_posture_score/index.js";
import { tool as t_securityhub_insight_explorer } from "./tools/tl_securityhub_insight_explorer/index.js";
import { tool as t_securityhub_standards_compliance } from "./tools/tl_securityhub_standards_compliance/index.js";
import { tool as t_threat_detection_dashboard } from "./tools/tl_threat_detection_dashboard/index.js";
import { tool as t_vulnerability_triage } from "./tools/tl_vulnerability_triage/index.js";
import { tool as t_waf_acl_inventory } from "./tools/tl_waf_acl_inventory/index.js";
import { tool as t_waf_ip_set_inspector } from "./tools/tl_waf_ip_set_inspector/index.js";
import { tool as t_waf_rule_effectiveness } from "./tools/tl_waf_rule_effectiveness/index.js";

export const tools: ToolModule<unknown, AwsSecurityProvider>[] = [
  t_encryption_key_audit,
  t_guardduty_detector_status,
  t_guardduty_finding_details,
  t_inspector_coverage_report,
  t_inspector_finding_details,
  t_kms_key_inventory,
  t_kms_key_policy_analyzer,
  t_secrets_inventory,
  t_secrets_policy_analyzer,
  t_secrets_rotation_compliance,
  t_security_findings_unified,
  t_security_posture_score,
  t_securityhub_insight_explorer,
  t_securityhub_standards_compliance,
  t_threat_detection_dashboard,
  t_vulnerability_triage,
  t_waf_acl_inventory,
  t_waf_ip_set_inspector,
  t_waf_rule_effectiveness,
];

export const toolByName: Record<string, ToolModule<unknown, AwsSecurityProvider>> = Object.fromEntries(
  tools.map((t) => [t.name, t]),
);
