// Internal types for artifact domain audit handler

export interface ArtifactDomainAuditResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
