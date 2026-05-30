import { z } from "zod";

export const RotationSetupValidatorInput = z.object({
  team_id: z
    .string().max(1024)
    .describe(
      "PagerDuty team ID whose on-call rotation setup is being validated. Scopes user membership, schedule, and escalation policy queries.",
    ),
  schedule_id: z
    .string().max(1024)
    .optional()
    .describe(
      "ID of the specific schedule to deep-validate with layer and override analysis. If omitted, the first schedule found for the team is used.",
    ),
  escalation_policy_id: z
    .string().max(1024)
    .optional()
    .describe(
      "ID of the escalation policy to verify wiring against the validated schedule. If omitted, escalation policy wiring validation is skipped.",
    ),
  mode: z
    .string().max(256)
    .optional()
    .default("ROTATION_SETUP")
    .describe(
      "Validation mode: ROTATION_SETUP checks layer configuration and user membership; OVERRIDE_VALIDATION additionally checks override conflicts and coverage gaps in the given time window.",
    ),
  override_since: z
    .string().max(1024)
    .optional()
    .describe(
      "ISO 8601 start datetime for the override coverage window check. Used in OVERRIDE_VALIDATION mode. Defaults to current datetime if omitted.",
    ),
  override_until: z
    .string().max(1024)
    .optional()
    .describe(
      "ISO 8601 end datetime for the override coverage window check. Used in OVERRIDE_VALIDATION mode. Defaults to current datetime plus 14 days if omitted.",
    ),
}).strict();

export type RotationSetupValidatorParams = z.infer<typeof RotationSetupValidatorInput>;
