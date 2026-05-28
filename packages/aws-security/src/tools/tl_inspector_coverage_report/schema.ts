import { z } from "zod";
export const InspectorCoverageReportInput = z.object({});
export type InspectorCoverageReportParams = z.infer<typeof InspectorCoverageReportInput>;
