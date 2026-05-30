import { z } from "zod";
import { projectRefSchema } from "../../schemas/common.js";

export const SsoProviderStatusInput = z.object({
  project_ref: projectRefSchema.describe(
    "The Supabase project reference ID (short alphanumeric string) that uniquely identifies the project whose SSO providers will be inspected or triaged.",
  ),
  mode: z.enum(["onboarding", "triage"]).describe(
    "Execution mode: 'onboarding' to check domain conflicts and retrieve SAML SP metadata for a new enterprise provider; 'triage' to inspect provider certificate and correlate audit log failures.",
  ),
  domain: z.string().max(1024).describe(
    "Enterprise customer domain (e.g., 'acme.com') used for domain conflict detection in onboarding mode or to identify the failing SSO provider by domain in triage mode.",
  ),
  provider_id: z.string().max(1024).nullable().optional().describe(
    "UUID of the specific SSO provider to retrieve via GET_ONE. In triage mode, overrides the domain-resolved provider ID. In onboarding mode, used for post-creation record verification. If omitted, provider_id is resolved from the domain match in c1.",
  ),
  failure_onset_time: z.string().max(1024).nullable().optional().describe(
    "ISO 8601 timestamp of the approximate SSO login failure onset (e.g., '2026-03-18T09:00:00Z'). Used in triage mode to scope the audit log query window. Defaults to 24 hours before invocation time if omitted.",
  ),
}).strict();

export type SsoProviderStatusParams = z.infer<typeof SsoProviderStatusInput>;
