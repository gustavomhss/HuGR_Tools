import { z } from "zod";
export const MacieSensitiveDataScanInput = z.object({ job_status: z.string().max(1024).optional().describe("Filter by job status: RUNNING, COMPLETE, CANCELLED (default: all)"), limit: z.number().optional().describe("Max jobs to return (default 20)") });
export type MacieSensitiveDataScanParams = z.infer<typeof MacieSensitiveDataScanInput>;
