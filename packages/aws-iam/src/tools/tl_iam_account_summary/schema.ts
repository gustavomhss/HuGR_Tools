import { z } from "zod";

export const IamAccountSummaryInput = z.object({});

export type IamAccountSummaryParams = z.infer<typeof IamAccountSummaryInput>;
