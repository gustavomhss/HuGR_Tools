// Intelligence server — 13 tools
// Covers: Radar, threat landscape, Cloudforce One, phishing, BGP anomalies,
// provider outage, API governance, performance analysis, log destinations

import { createServer } from "../server-factory.js";

// --- Handler imports ---
import { bgpAnomalyInvestigationHandler } from "../tools/tl_bgp_anomaly_investigation/handler.js";
import { weeklyThreatLandscapeHandler } from "../tools/tl_weekly_threat_landscape/handler.js";
import { threatTriageHandler } from "../tools/tl_threat_triage/handler.js";
import { phishingTakedownHandler } from "../tools/tl_phishing_takedown/handler.js";
import { campaignIocInvestigationHandler } from "../tools/tl_campaign_ioc_investigation/handler.js";
import { batchIntelligenceEnrichmentHandler } from "../tools/tl_batch_intelligence_enrichment/handler.js";
import { rfiScopingHandler } from "../tools/tl_rfi_scoping/handler.js";
import { strategicSecurityReportHandler } from "../tools/tl_strategic_security_report/handler.js";
import { abuseCaseInvestigationHandler } from "../tools/tl_abuse_case_investigation/handler.js";
import { providerOutageDiagnosisHandler } from "../tools/tl_provider_outage_diagnosis/handler.js";
import { apiEndpointGovernanceHandler } from "../tools/tl_api_endpoint_governance/handler.js";
import { performanceRegressionAnalysisHandler } from "../tools/tl_performance_regression_analysis/handler.js";
import { logDestinationReadinessHandler } from "../tools/tl_log_destination_readiness/handler.js";

// --- Schema imports ---
import { BgpAnomalyInvestigationInput } from "../tools/tl_bgp_anomaly_investigation/schema.js";
import { WeeklyThreatLandscapeInput } from "../tools/tl_weekly_threat_landscape/schema.js";
import { ThreatTriageInput } from "../tools/tl_threat_triage/schema.js";
import { PhishingTakedownInput } from "../tools/tl_phishing_takedown/schema.js";
import { CampaignIocInvestigationInput } from "../tools/tl_campaign_ioc_investigation/schema.js";
import { BatchIntelligenceEnrichmentInput } from "../tools/tl_batch_intelligence_enrichment/schema.js";
import { RfiScopingInput } from "../tools/tl_rfi_scoping/schema.js";
import { StrategicSecurityReportInput } from "../tools/tl_strategic_security_report/schema.js";
import { AbuseCaseInvestigationInput } from "../tools/tl_abuse_case_investigation/schema.js";
import { ProviderOutageDiagnosisInput } from "../tools/tl_provider_outage_diagnosis/schema.js";
import { ApiEndpointGovernanceInput } from "../tools/tl_api_endpoint_governance/schema.js";
import { PerformanceRegressionAnalysisInput } from "../tools/tl_performance_regression_analysis/schema.js";
import { LogDestinationReadinessInput } from "../tools/tl_log_destination_readiness/schema.js";

// --- Description imports ---
import { TOOL_DESCRIPTIONS } from "../tools/descriptions.js";

const tools = {
  cf_bgp_anomaly_investigation: bgpAnomalyInvestigationHandler,
  cf_weekly_threat_landscape: weeklyThreatLandscapeHandler,
  cf_threat_triage: threatTriageHandler,
  cf_phishing_takedown: phishingTakedownHandler,
  cf_campaign_ioc_investigation: campaignIocInvestigationHandler,
  cf_batch_intelligence_enrichment: batchIntelligenceEnrichmentHandler,
  cf_rfi_scoping: rfiScopingHandler,
  cf_strategic_security_report: strategicSecurityReportHandler,
  cf_abuse_case_investigation: abuseCaseInvestigationHandler,
  cf_provider_outage_diagnosis: providerOutageDiagnosisHandler,
  cf_api_endpoint_governance: apiEndpointGovernanceHandler,
  cf_performance_regression_analysis: performanceRegressionAnalysisHandler,
  cf_log_destination_readiness: logDestinationReadinessHandler,
} as const;

const schemas = {
  cf_bgp_anomaly_investigation: BgpAnomalyInvestigationInput,
  cf_weekly_threat_landscape: WeeklyThreatLandscapeInput,
  cf_threat_triage: ThreatTriageInput,
  cf_phishing_takedown: PhishingTakedownInput,
  cf_campaign_ioc_investigation: CampaignIocInvestigationInput,
  cf_batch_intelligence_enrichment: BatchIntelligenceEnrichmentInput,
  cf_rfi_scoping: RfiScopingInput,
  cf_strategic_security_report: StrategicSecurityReportInput,
  cf_abuse_case_investigation: AbuseCaseInvestigationInput,
  cf_provider_outage_diagnosis: ProviderOutageDiagnosisInput,
  cf_api_endpoint_governance: ApiEndpointGovernanceInput,
  cf_performance_regression_analysis: PerformanceRegressionAnalysisInput,
  cf_log_destination_readiness: LogDestinationReadinessInput,
} as const;

const toolNames = Object.keys(tools) as Array<keyof typeof tools>;
const descriptions: Record<string, string> = {};
for (const name of toolNames) {
  descriptions[name] = TOOL_DESCRIPTIONS[name];
}

export const intelServer = createServer({
  name: "hugr-cloudflare-intel",
  tools,
  schemas,
  descriptions,
});

export const { handleRequest, listTools } = intelServer;
