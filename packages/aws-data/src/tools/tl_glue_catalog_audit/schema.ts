import { z } from "zod";

export const GlueCatalogAuditInput = z.object({
  database_name: z.string().max(256).optional().describe("Specific database to audit (omit to list all databases)"),
  limit: z.number().optional().default(50).describe("Max items to return (default: 50)"),
  cursor: z.string().max(1024).optional().describe("Continuation token from a prior truncated call to page beyond 1,000 items"),
});

export type GlueCatalogAuditParams = z.infer<typeof GlueCatalogAuditInput>;
