// Workers & Compute server — 14 tools
// Covers: Workers, Pages, R2, D1, AI models, Vectorize, Hyperdrive,
// Browser Rendering, AiSearch, AI Gateway

import { createServer } from "../server-factory.js";

// --- Handler imports ---
import { modelCatalogExplorerHandler } from "../tools/tl_model_catalog_explorer/handler.js";
import { vectorIndexAuditHandler } from "../tools/tl_vector_index_audit/handler.js";
import { embeddingReadinessCheckHandler } from "../tools/tl_embedding_readiness_check/handler.js";
import { workerDependencyDiagnosisHandler } from "../tools/tl_worker_dependency_diagnosis/handler.js";
import { deploymentReadinessCheckHandler } from "../tools/tl_deployment_readiness_check/handler.js";
import { buildPipelineInvestigationHandler } from "../tools/tl_build_pipeline_investigation/handler.js";
import { hyperdrivePerformanceAuditHandler } from "../tools/tl_hyperdrive_performance_audit/handler.js";
import { platformIncidentTriageHandler } from "../tools/tl_platform_incident_triage/handler.js";
import { pipelineInfrastructureSurveyHandler } from "../tools/tl_pipeline_infrastructure_survey/handler.js";
import { extractionMethodEvaluationHandler } from "../tools/tl_extraction_method_evaluation/handler.js";
import { crawlFailureDiagnosisHandler } from "../tools/tl_crawl_failure_diagnosis/handler.js";
import { ragDeploymentMonitorHandler } from "../tools/tl_rag_deployment_monitor/handler.js";
import { searchRelevanceDiagnosisHandler } from "../tools/tl_search_relevance_diagnosis/handler.js";
import { gatewayOperationsAuditHandler } from "../tools/tl_gateway_operations_audit/handler.js";

// --- Schema imports ---
import { ModelCatalogExplorerInput } from "../tools/tl_model_catalog_explorer/schema.js";
import { VectorIndexAuditInput } from "../tools/tl_vector_index_audit/schema.js";
import { EmbeddingReadinessCheckInput } from "../tools/tl_embedding_readiness_check/schema.js";
import { WorkerDependencyDiagnosisInput } from "../tools/tl_worker_dependency_diagnosis/schema.js";
import { DeploymentReadinessCheckInput } from "../tools/tl_deployment_readiness_check/schema.js";
import { BuildPipelineInvestigationInput } from "../tools/tl_build_pipeline_investigation/schema.js";
import { HyperdrivePerformanceAuditInput } from "../tools/tl_hyperdrive_performance_audit/schema.js";
import { PlatformIncidentTriageInput } from "../tools/tl_platform_incident_triage/schema.js";
import { PipelineInfrastructureSurveyInput } from "../tools/tl_pipeline_infrastructure_survey/schema.js";
import { ExtractionMethodEvaluationInput } from "../tools/tl_extraction_method_evaluation/schema.js";
import { CrawlFailureDiagnosisInput } from "../tools/tl_crawl_failure_diagnosis/schema.js";
import { RagDeploymentMonitorInput } from "../tools/tl_rag_deployment_monitor/schema.js";
import { SearchRelevanceDiagnosisInput } from "../tools/tl_search_relevance_diagnosis/schema.js";
import { GatewayOperationsAuditInput } from "../tools/tl_gateway_operations_audit/schema.js";

// --- Description imports ---
import { TOOL_DESCRIPTIONS } from "../tools/descriptions.js";

const tools = {
  cf_model_catalog_explorer: modelCatalogExplorerHandler,
  cf_vector_index_audit: vectorIndexAuditHandler,
  cf_embedding_readiness_check: embeddingReadinessCheckHandler,
  cf_worker_dependency_diagnosis: workerDependencyDiagnosisHandler,
  cf_deployment_readiness_check: deploymentReadinessCheckHandler,
  cf_build_pipeline_investigation: buildPipelineInvestigationHandler,
  cf_hyperdrive_performance_audit: hyperdrivePerformanceAuditHandler,
  cf_platform_incident_triage: platformIncidentTriageHandler,
  cf_pipeline_infrastructure_survey: pipelineInfrastructureSurveyHandler,
  cf_extraction_method_evaluation: extractionMethodEvaluationHandler,
  cf_crawl_failure_diagnosis: crawlFailureDiagnosisHandler,
  cf_rag_deployment_monitor: ragDeploymentMonitorHandler,
  cf_search_relevance_diagnosis: searchRelevanceDiagnosisHandler,
  cf_gateway_operations_audit: gatewayOperationsAuditHandler,
} as const;

const schemas = {
  cf_model_catalog_explorer: ModelCatalogExplorerInput,
  cf_vector_index_audit: VectorIndexAuditInput,
  cf_embedding_readiness_check: EmbeddingReadinessCheckInput,
  cf_worker_dependency_diagnosis: WorkerDependencyDiagnosisInput,
  cf_deployment_readiness_check: DeploymentReadinessCheckInput,
  cf_build_pipeline_investigation: BuildPipelineInvestigationInput,
  cf_hyperdrive_performance_audit: HyperdrivePerformanceAuditInput,
  cf_platform_incident_triage: PlatformIncidentTriageInput,
  cf_pipeline_infrastructure_survey: PipelineInfrastructureSurveyInput,
  cf_extraction_method_evaluation: ExtractionMethodEvaluationInput,
  cf_crawl_failure_diagnosis: CrawlFailureDiagnosisInput,
  cf_rag_deployment_monitor: RagDeploymentMonitorInput,
  cf_search_relevance_diagnosis: SearchRelevanceDiagnosisInput,
  cf_gateway_operations_audit: GatewayOperationsAuditInput,
} as const;

const toolNames = Object.keys(tools) as Array<keyof typeof tools>;
const descriptions: Record<string, string> = {};
for (const name of toolNames) {
  descriptions[name] = TOOL_DESCRIPTIONS[name];
}

export const workersServer = createServer({
  name: "hugr-cloudflare-workers",
  tools,
  schemas,
  descriptions,
});

export const { handleRequest, listTools } = workersServer;
