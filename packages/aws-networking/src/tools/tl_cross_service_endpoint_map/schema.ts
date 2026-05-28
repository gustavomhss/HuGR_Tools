import { z } from "zod";

export const CrossServiceEndpointMapInput = z.object({
});

export type CrossServiceEndpointMapParams = z.infer<typeof CrossServiceEndpointMapInput>;
