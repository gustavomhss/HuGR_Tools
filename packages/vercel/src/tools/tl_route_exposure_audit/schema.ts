import { z } from "zod";

export const RouteExposureAuditInput = z.object({
  team_id: z.string().max(1024).describe("The Vercel team ID used to scope the multi-project route audit"),
  project_name_filter: z
    .string().max(4096)
    .optional()
    .describe("Substring filter applied to project names; only projects whose name contains this value are audited"),
  limit: z
    .number()
    .optional()
    .default(20)
    .describe("Maximum number of projects to include in the audit scan (caps the initial project list response)"),
  route_type_filter: z
    .string().max(4096)
    .optional()
    .describe("Filter audited routes by type: redirect, rewrite, or header; omit to audit all route types"),
  cursor: z.string().optional().describe(
    "Pagination cursor — opaque token from a prior truncated response's pagination.nextCursor",
  ),
}).strict();

export type RouteExposureAuditParams = z.infer<typeof RouteExposureAuditInput>;
