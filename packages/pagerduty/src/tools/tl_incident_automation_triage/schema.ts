import { z } from "zod";

export const IncidentAutomationTriageInput = z.object({
  incident_id: z
    .string().max(1024)
    .describe(
      "The PagerDuty ID of the P1 incident currently under triage (e.g. 'Q2BKPZRYNHE3TH')",
    ),
  mode: z
    .string().max(256)
    .optional()
    .default("RUNBOOK")
    .describe(
      "Triage mode: RUNBOOK surfaces available automation actions ranked by recency; WORKFLOW_STATUS checks incident workflow execution status",
    ),
  service_name_override: z
    .string().max(1024)
    .optional()
    .describe(
      "Override the service name used for filtering automation actions and workflows; auto-resolved from the incident if omitted",
    ),
}).strict();

export type IncidentAutomationTriageParams = z.infer<typeof IncidentAutomationTriageInput>;
