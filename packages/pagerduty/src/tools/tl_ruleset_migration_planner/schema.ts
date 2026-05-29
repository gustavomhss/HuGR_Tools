import { z } from "zod";

export const RulesetMigrationPlannerInput = z.object({
  service_id: z
    .string()
    .describe(
      "The PagerDuty service ID to generate the ruleset-to-event-orchestration migration plan for.",
    ),
  ruleset_id: z
    .string()
    .optional()
    .describe(
      "Specific ruleset ID to analyze. If omitted, all rulesets are listed and scanned to find those that route events to the target service.",
    ),
}).strict();

export type RulesetMigrationPlannerParams = z.infer<typeof RulesetMigrationPlannerInput>;
