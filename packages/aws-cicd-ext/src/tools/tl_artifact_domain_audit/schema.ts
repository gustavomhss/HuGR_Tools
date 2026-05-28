import { z } from "zod";

export const ArtifactDomainAuditInput = z.object({
  domain: z.string().optional().describe("Specific CodeArtifact domain name (optional, lists all if omitted)"),
});

export type ArtifactDomainAuditParams = z.infer<typeof ArtifactDomainAuditInput>;
