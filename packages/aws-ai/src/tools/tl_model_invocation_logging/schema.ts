import { z } from "zod";
export const ModelInvocationLoggingInput = z.object({});
export type ModelInvocationLoggingParams = z.infer<typeof ModelInvocationLoggingInput>;
