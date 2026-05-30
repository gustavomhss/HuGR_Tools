import { z } from "zod";

export const DirectConnectStatusInput = z.object({
  connection_id: z.string().max(1024).optional().describe("Specific Direct Connect connection ID (optional, lists all if omitted)"),
});

export type DirectConnectStatusParams = z.infer<typeof DirectConnectStatusInput>;
