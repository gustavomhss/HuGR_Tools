// Security server — 16 tools
// Covers: WAF, DLP, credentials, device posture, Zero Trust Access,
// Gateway, enrollment, account security, security posture, PageShield

import { createServer } from "../server-factory.js";

// --- Handler imports ---
import { wafIncidentTriageHandler } from "../tools/tl_waf_incident_triage/handler.js";
import { wafRuleInvestigationHandler } from "../tools/tl_waf_rule_investigation/handler.js";
import { firewallEffectivenessAuditHandler } from "../tools/tl_firewall_effectiveness_audit/handler.js";
import { botDefenseTuningHandler } from "../tools/tl_bot_defense_tuning/handler.js";
import { credentialLeakAssessmentHandler } from "../tools/tl_credential_leak_assessment/handler.js";
import { credentialRotationAuditHandler } from "../tools/tl_credential_rotation_audit/handler.js";
import { dlpComplianceMappingHandler } from "../tools/tl_dlp_compliance_mapping/handler.js";
import { dlpViolationTriageHandler } from "../tools/tl_dlp_violation_triage/handler.js";
import { devicePostureTriageHandler } from "../tools/tl_device_posture_triage/handler.js";
import { accessArchitectureLandscapeHandler } from "../tools/tl_access_architecture_landscape/handler.js";
import { identityIncidentTriageHandler } from "../tools/tl_identity_incident_triage/handler.js";
import { gatewayRuleAuditHandler } from "../tools/tl_gateway_rule_audit/handler.js";
import { enrollmentInvestigationHandler } from "../tools/tl_enrollment_investigation/handler.js";
import { accountSecurityInvestigationHandler } from "../tools/tl_account_security_investigation/handler.js";
import { securityPostureAuditHandler } from "../tools/tl_security_posture_audit/handler.js";
import { clientSideThreatAnalysisHandler } from "../tools/tl_client_side_threat_analysis/handler.js";

// --- Schema imports ---
import { WafIncidentTriageInput } from "../tools/tl_waf_incident_triage/schema.js";
import { WafRuleInvestigationInput } from "../tools/tl_waf_rule_investigation/schema.js";
import { FirewallEffectivenessAuditInput } from "../tools/tl_firewall_effectiveness_audit/schema.js";
import { BotDefenseTuningInput } from "../tools/tl_bot_defense_tuning/schema.js";
import { CredentialLeakAssessmentInput } from "../tools/tl_credential_leak_assessment/schema.js";
import { CredentialRotationAuditInput } from "../tools/tl_credential_rotation_audit/schema.js";
import { DlpComplianceMappingInput } from "../tools/tl_dlp_compliance_mapping/schema.js";
import { DlpViolationTriageInput } from "../tools/tl_dlp_violation_triage/schema.js";
import { DevicePostureTriageInput } from "../tools/tl_device_posture_triage/schema.js";
import { AccessArchitectureLandscapeInput } from "../tools/tl_access_architecture_landscape/schema.js";
import { IdentityIncidentTriageInput } from "../tools/tl_identity_incident_triage/schema.js";
import { GatewayRuleAuditInput } from "../tools/tl_gateway_rule_audit/schema.js";
import { EnrollmentInvestigationInput } from "../tools/tl_enrollment_investigation/schema.js";
import { AccountSecurityInvestigationInput } from "../tools/tl_account_security_investigation/schema.js";
import { SecurityPostureAuditInput } from "../tools/tl_security_posture_audit/schema.js";
import { ClientSideThreatAnalysisInput } from "../tools/tl_client_side_threat_analysis/schema.js";

// --- Description imports ---
import { TOOL_DESCRIPTIONS } from "../tools/descriptions.js";

const tools = {
  cf_waf_incident_triage: wafIncidentTriageHandler,
  cf_waf_rule_investigation: wafRuleInvestigationHandler,
  cf_firewall_effectiveness_audit: firewallEffectivenessAuditHandler,
  cf_bot_defense_tuning: botDefenseTuningHandler,
  cf_credential_leak_assessment: credentialLeakAssessmentHandler,
  cf_credential_rotation_audit: credentialRotationAuditHandler,
  cf_dlp_compliance_mapping: dlpComplianceMappingHandler,
  cf_dlp_violation_triage: dlpViolationTriageHandler,
  cf_device_posture_triage: devicePostureTriageHandler,
  cf_access_architecture_landscape: accessArchitectureLandscapeHandler,
  cf_identity_incident_triage: identityIncidentTriageHandler,
  cf_gateway_rule_audit: gatewayRuleAuditHandler,
  cf_enrollment_investigation: enrollmentInvestigationHandler,
  cf_account_security_investigation: accountSecurityInvestigationHandler,
  cf_security_posture_audit: securityPostureAuditHandler,
  cf_client_side_threat_analysis: clientSideThreatAnalysisHandler,
} as const;

const schemas = {
  cf_waf_incident_triage: WafIncidentTriageInput,
  cf_waf_rule_investigation: WafRuleInvestigationInput,
  cf_firewall_effectiveness_audit: FirewallEffectivenessAuditInput,
  cf_bot_defense_tuning: BotDefenseTuningInput,
  cf_credential_leak_assessment: CredentialLeakAssessmentInput,
  cf_credential_rotation_audit: CredentialRotationAuditInput,
  cf_dlp_compliance_mapping: DlpComplianceMappingInput,
  cf_dlp_violation_triage: DlpViolationTriageInput,
  cf_device_posture_triage: DevicePostureTriageInput,
  cf_access_architecture_landscape: AccessArchitectureLandscapeInput,
  cf_identity_incident_triage: IdentityIncidentTriageInput,
  cf_gateway_rule_audit: GatewayRuleAuditInput,
  cf_enrollment_investigation: EnrollmentInvestigationInput,
  cf_account_security_investigation: AccountSecurityInvestigationInput,
  cf_security_posture_audit: SecurityPostureAuditInput,
  cf_client_side_threat_analysis: ClientSideThreatAnalysisInput,
} as const;

const toolNames = Object.keys(tools) as Array<keyof typeof tools>;
const descriptions: Record<string, string> = {};
for (const name of toolNames) {
  descriptions[name] = TOOL_DESCRIPTIONS[name];
}

export const securityServer = createServer({
  name: "hugr-cloudflare-security",
  tools,
  schemas,
  descriptions,
});

export const { handleRequest, listTools } = securityServer;
