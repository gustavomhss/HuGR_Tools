import { z } from "zod";

export const ProjectDsnAuditInput = z.object({
  organization_slug: z
    .string().max(1024)
    .describe(
      "Sentry organization slug or numeric ID used to scope the DSN audit search across all projects in the org",
    ),
  compromised_dsn: z
    .string().max(1024)
    .describe(
      "Full DSN URL string suspected of being compromised; used to identify the affected project by parsing the embedded numeric project ID and to flag the matching client key in the audit output",
    ),
}).strict();

export type ProjectDsnAuditParams = z.infer<typeof ProjectDsnAuditInput>;
