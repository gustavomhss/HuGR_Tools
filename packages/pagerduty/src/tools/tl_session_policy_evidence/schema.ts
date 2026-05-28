import { z } from "zod";

export const SessionPolicyEvidenceInput = z.object({});

export type SessionPolicyEvidenceParams = z.infer<typeof SessionPolicyEvidenceInput>;
