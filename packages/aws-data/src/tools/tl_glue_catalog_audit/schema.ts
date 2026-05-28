import { z } from "zod";

export const GlueCatalogAuditInput = z.object({
  database_name: z.string().optional().describe("Specific database to audit (omit to list all databases)"),
  limit: z.number().optional().default(50).describe("Max items to return (default: 50)"),
});

export type GlueCatalogAuditParams = z.infer<typeof GlueCatalogAuditInput>;
