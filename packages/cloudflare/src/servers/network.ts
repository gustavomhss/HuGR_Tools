// Network server — 14 tools
// Covers: WARP connectivity, Magic Transit/WAN, Spectrum, load balancers,
// BGP, interconnects, BYOIP, PCAP, DEX, fleet compliance

import { createServer } from "../server-factory.js";

// --- Handler imports ---
import { connectivityInvestigationHandler } from "../tools/tl_connectivity_investigation/handler.js";
import { emergencyNetworkTriageHandler } from "../tools/tl_emergency_network_triage/handler.js";
import { siteOnboardingAssessmentHandler } from "../tools/tl_site_onboarding_assessment/handler.js";
import { spectrumProxyAuditHandler } from "../tools/tl_spectrum_proxy_audit/handler.js";
import { incidentTriageHandler } from "../tools/tl_incident_triage/handler.js";
import { poolTopologyAuditHandler } from "../tools/tl_pool_topology_audit/handler.js";
import { interconnectCapacityReviewHandler } from "../tools/tl_interconnect_capacity_review/handler.js";
import { prefixOnboardingReadinessHandler } from "../tools/tl_prefix_onboarding_readiness/handler.js";
import { addressMapAuditHandler } from "../tools/tl_address_map_audit/handler.js";
import { pcapTrafficInvestigationHandler } from "../tools/tl_pcap_traffic_investigation/handler.js";
import { cloudOnrampDiscoveryHandler } from "../tools/tl_cloud_onramp_discovery/handler.js";
import { networkInfrastructureAssessmentHandler } from "../tools/tl_network_infrastructure_assessment/handler.js";
import { dexBaselineAssessmentHandler } from "../tools/tl_dex_baseline_assessment/handler.js";
import { fleetVersionComplianceHandler } from "../tools/tl_fleet_version_compliance/handler.js";

// --- Schema imports ---
import { ConnectivityInvestigationInput } from "../tools/tl_connectivity_investigation/schema.js";
import { EmergencyNetworkTriageInput } from "../tools/tl_emergency_network_triage/schema.js";
import { SiteOnboardingAssessmentInput } from "../tools/tl_site_onboarding_assessment/schema.js";
import { SpectrumProxyAuditInput } from "../tools/tl_spectrum_proxy_audit/schema.js";
import { IncidentTriageInput } from "../tools/tl_incident_triage/schema.js";
import { PoolTopologyAuditInput } from "../tools/tl_pool_topology_audit/schema.js";
import { InterconnectCapacityReviewInput } from "../tools/tl_interconnect_capacity_review/schema.js";
import { PrefixOnboardingReadinessInput } from "../tools/tl_prefix_onboarding_readiness/schema.js";
import { AddressMapAuditInput } from "../tools/tl_address_map_audit/schema.js";
import { PcapTrafficInvestigationInput } from "../tools/tl_pcap_traffic_investigation/schema.js";
import { CloudOnrampDiscoveryInput } from "../tools/tl_cloud_onramp_discovery/schema.js";
import { NetworkInfrastructureAssessmentInput } from "../tools/tl_network_infrastructure_assessment/schema.js";
import { DexBaselineAssessmentInput } from "../tools/tl_dex_baseline_assessment/schema.js";
import { FleetVersionComplianceInput } from "../tools/tl_fleet_version_compliance/schema.js";

// --- Description imports ---
import { TOOL_DESCRIPTIONS } from "../tools/descriptions.js";

const tools = {
  cf_connectivity_investigation: connectivityInvestigationHandler,
  cf_emergency_network_triage: emergencyNetworkTriageHandler,
  cf_site_onboarding_assessment: siteOnboardingAssessmentHandler,
  cf_spectrum_proxy_audit: spectrumProxyAuditHandler,
  cf_incident_triage: incidentTriageHandler,
  cf_pool_topology_audit: poolTopologyAuditHandler,
  cf_interconnect_capacity_review: interconnectCapacityReviewHandler,
  cf_prefix_onboarding_readiness: prefixOnboardingReadinessHandler,
  cf_address_map_audit: addressMapAuditHandler,
  cf_pcap_traffic_investigation: pcapTrafficInvestigationHandler,
  cf_cloud_onramp_discovery: cloudOnrampDiscoveryHandler,
  cf_network_infrastructure_assessment: networkInfrastructureAssessmentHandler,
  cf_dex_baseline_assessment: dexBaselineAssessmentHandler,
  cf_fleet_version_compliance: fleetVersionComplianceHandler,
} as const;

const schemas = {
  cf_connectivity_investigation: ConnectivityInvestigationInput,
  cf_emergency_network_triage: EmergencyNetworkTriageInput,
  cf_site_onboarding_assessment: SiteOnboardingAssessmentInput,
  cf_spectrum_proxy_audit: SpectrumProxyAuditInput,
  cf_incident_triage: IncidentTriageInput,
  cf_pool_topology_audit: PoolTopologyAuditInput,
  cf_interconnect_capacity_review: InterconnectCapacityReviewInput,
  cf_prefix_onboarding_readiness: PrefixOnboardingReadinessInput,
  cf_address_map_audit: AddressMapAuditInput,
  cf_pcap_traffic_investigation: PcapTrafficInvestigationInput,
  cf_cloud_onramp_discovery: CloudOnrampDiscoveryInput,
  cf_network_infrastructure_assessment: NetworkInfrastructureAssessmentInput,
  cf_dex_baseline_assessment: DexBaselineAssessmentInput,
  cf_fleet_version_compliance: FleetVersionComplianceInput,
} as const;

const toolNames = Object.keys(tools) as Array<keyof typeof tools>;
const descriptions: Record<string, string> = {};
for (const name of toolNames) {
  descriptions[name] = TOOL_DESCRIPTIONS[name];
}

export const networkServer = createServer({
  name: "hugr-cloudflare-network",
  tools,
  schemas,
  descriptions,
});

export const { handleRequest, listTools } = networkServer;
