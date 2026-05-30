import { z } from "zod";

export const StorageUsageAnalysisInput = z.object({
  account_id: z
    .string().max(1024)
    .describe("The Cloudflare account identifier to audit for video storage usage"),
  creator: z
    .string().max(1024)
    .optional()
    .describe("Filter video inventory and storage stats to a specific creator identifier"),
  start_date: z
    .string().max(1024)
    .optional()
    .describe(
      "ISO 8601 date to include only videos created on or after this date (e.g. 2024-01-01)",
    ),
  end_date: z
    .string().max(1024)
    .optional()
    .describe(
      "ISO 8601 date to include only videos created on or before this date (e.g. 2024-03-31)",
    ),
}).strict();

export type StorageUsageAnalysisParams = z.infer<typeof StorageUsageAnalysisInput>;
