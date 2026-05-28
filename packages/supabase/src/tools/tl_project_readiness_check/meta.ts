// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "supabase_project_readiness_check" as const,
  description: `Validates pre-conditions and polls provisioning status for new projects and preview branches until they reach ACTIVE state. In project provisioning mode, confirms org existence, checks for naming conflicts, enumerates valid regions, and verifies that all sub-services are simultaneously healthy before handoff. In branch setup mode, confirms the production project is healthy before branch creation, polls branch status to ACTIVE, and validates the schema diff contains only the expected migrations from the current pull request.`,
};
