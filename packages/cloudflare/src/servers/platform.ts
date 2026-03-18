// Platform & Admin server — 15 tools
// Covers: billing, IAM, alerting, Stream (video), Images, Zaraz,
// resource management, org migration, monetization, meetings, AI governance

import { createServer } from "../server-factory.js";

// --- Handler imports ---
import { billingCostAnalysisHandler } from "../tools/tl_billing_cost_analysis/handler.js";
import { alertPolicyAuditHandler } from "../tools/tl_alert_policy_audit/handler.js";
import { onboardingReadinessCheckHandler } from "../tools/tl_onboarding_readiness_check/handler.js";
import { orgMigrationAssessmentHandler } from "../tools/tl_org_migration_assessment/handler.js";
import { resourceCatalogReviewHandler } from "../tools/tl_resource_catalog_review/handler.js";
import { resourceSharingAuditHandler } from "../tools/tl_resource_sharing_audit/handler.js";
import { monetizationHealthCheckHandler } from "../tools/tl_monetization_health_check/handler.js";
import { imageVariantAuditHandler } from "../tools/tl_image_variant_audit/handler.js";
import { storageUsageAnalysisHandler } from "../tools/tl_storage_usage_analysis/handler.js";
import { livestreamReadinessHandler } from "../tools/tl_livestream_readiness/handler.js";
import { broadcastDiagnosisHandler } from "../tools/tl_broadcast_diagnosis/handler.js";
import { meetingCompliancePackageHandler } from "../tools/tl_meeting_compliance_package/handler.js";
import { meetingIncidentTriageHandler } from "../tools/tl_meeting_incident_triage/handler.js";
import { aiGovernanceAuditHandler } from "../tools/tl_ai_governance_audit/handler.js";
import { sreAlertInvestigationHandler } from "../tools/tl_sre_alert_investigation/handler.js";

// --- Schema imports ---
import { BillingCostAnalysisInput } from "../tools/tl_billing_cost_analysis/schema.js";
import { AlertPolicyAuditInput } from "../tools/tl_alert_policy_audit/schema.js";
import { OnboardingReadinessCheckInput } from "../tools/tl_onboarding_readiness_check/schema.js";
import { OrgMigrationAssessmentInput } from "../tools/tl_org_migration_assessment/schema.js";
import { ResourceCatalogReviewInput } from "../tools/tl_resource_catalog_review/schema.js";
import { ResourceSharingAuditInput } from "../tools/tl_resource_sharing_audit/schema.js";
import { MonetizationHealthCheckInput } from "../tools/tl_monetization_health_check/schema.js";
import { ImageVariantAuditInput } from "../tools/tl_image_variant_audit/schema.js";
import { StorageUsageAnalysisInput } from "../tools/tl_storage_usage_analysis/schema.js";
import { LivestreamReadinessInput } from "../tools/tl_livestream_readiness/schema.js";
import { BroadcastDiagnosisInput } from "../tools/tl_broadcast_diagnosis/schema.js";
import { MeetingCompliancePackageInput } from "../tools/tl_meeting_compliance_package/schema.js";
import { MeetingIncidentTriageInput } from "../tools/tl_meeting_incident_triage/schema.js";
import { AiGovernanceAuditInput } from "../tools/tl_ai_governance_audit/schema.js";
import { SreAlertInvestigationInput } from "../tools/tl_sre_alert_investigation/schema.js";

// --- Description imports ---
import { TOOL_DESCRIPTIONS } from "../tools/descriptions.js";

const tools = {
  cf_billing_cost_analysis: billingCostAnalysisHandler,
  cf_alert_policy_audit: alertPolicyAuditHandler,
  cf_onboarding_readiness_check: onboardingReadinessCheckHandler,
  cf_org_migration_assessment: orgMigrationAssessmentHandler,
  cf_resource_catalog_review: resourceCatalogReviewHandler,
  cf_resource_sharing_audit: resourceSharingAuditHandler,
  cf_monetization_health_check: monetizationHealthCheckHandler,
  cf_image_variant_audit: imageVariantAuditHandler,
  cf_storage_usage_analysis: storageUsageAnalysisHandler,
  cf_livestream_readiness: livestreamReadinessHandler,
  cf_broadcast_diagnosis: broadcastDiagnosisHandler,
  cf_meeting_compliance_package: meetingCompliancePackageHandler,
  cf_meeting_incident_triage: meetingIncidentTriageHandler,
  cf_ai_governance_audit: aiGovernanceAuditHandler,
  cf_sre_alert_investigation: sreAlertInvestigationHandler,
} as const;

const schemas = {
  cf_billing_cost_analysis: BillingCostAnalysisInput,
  cf_alert_policy_audit: AlertPolicyAuditInput,
  cf_onboarding_readiness_check: OnboardingReadinessCheckInput,
  cf_org_migration_assessment: OrgMigrationAssessmentInput,
  cf_resource_catalog_review: ResourceCatalogReviewInput,
  cf_resource_sharing_audit: ResourceSharingAuditInput,
  cf_monetization_health_check: MonetizationHealthCheckInput,
  cf_image_variant_audit: ImageVariantAuditInput,
  cf_storage_usage_analysis: StorageUsageAnalysisInput,
  cf_livestream_readiness: LivestreamReadinessInput,
  cf_broadcast_diagnosis: BroadcastDiagnosisInput,
  cf_meeting_compliance_package: MeetingCompliancePackageInput,
  cf_meeting_incident_triage: MeetingIncidentTriageInput,
  cf_ai_governance_audit: AiGovernanceAuditInput,
  cf_sre_alert_investigation: SreAlertInvestigationInput,
} as const;

const toolNames = Object.keys(tools) as Array<keyof typeof tools>;
const descriptions: Record<string, string> = {};
for (const name of toolNames) {
  descriptions[name] = TOOL_DESCRIPTIONS[name];
}

export const platformServer = createServer({
  name: "hugr-cloudflare-platform",
  tools,
  schemas,
  descriptions,
});

export const { handleRequest, listTools } = platformServer;
