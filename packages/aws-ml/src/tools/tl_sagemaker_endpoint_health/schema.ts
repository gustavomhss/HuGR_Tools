import { z } from "zod";

export const SagemakerEndpointHealthInput = z.object({
  endpoint_name: z.string().optional().describe("Specific endpoint name. If omitted, lists all endpoints."),
  status_filter: z.string().optional().describe("Filter by status: InService, Creating, Updating, Failed, Deleting"),
});

export type SagemakerEndpointHealthParams = z.infer<typeof SagemakerEndpointHealthInput>;
