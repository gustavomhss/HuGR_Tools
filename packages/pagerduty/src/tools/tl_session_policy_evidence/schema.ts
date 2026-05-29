import { z } from "zod";

export const SessionPolicyEvidenceInput = z.object({}).strict();

export type SessionPolicyEvidenceParams = z.infer<typeof SessionPolicyEvidenceInput>;
