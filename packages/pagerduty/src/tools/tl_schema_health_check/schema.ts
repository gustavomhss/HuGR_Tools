import { z } from "zod";

export const SchemaHealthCheckInput = z.object({
  audit_mode: z
    .string().max(1024)
    .describe(
      "Audit mode to execute: TYPE_AUDIT audits incident types and their type-specific field assignments with adoption rates, FIELD_AUDIT analyzes global custom field definitions and orphan gaps, TEMPLATE_AUDIT reviews template library standardization and duplicate coverage.",
    ),
  incident_type_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Specific incident type ID or name to scope TYPE_AUDIT to a single type. If omitted, all incident types are audited.",
    ),
  since: z
    .string().max(1024)
    .optional()
    .default("now-90d")
    .describe(
      "ISO 8601 start datetime for the incident usage statistics window (e.g. 2025-01-01T00:00:00Z). Defaults to 90 days before the current date.",
    ),
  until: z
    .string().max(1024)
    .optional()
    .default("now")
    .describe(
      "ISO 8601 end datetime for the incident usage statistics window. Defaults to the current timestamp at invocation time.",
    ),
  template_type: z
    .string().max(1024)
    .optional()
    .describe(
      "Filter templates by template_type string for TEMPLATE_AUDIT mode (e.g. 'status_update', 'postmortem'). If omitted, all template types are included.",
    ),
}).strict();

export type SchemaHealthCheckParams = z.infer<typeof SchemaHealthCheckInput>;
