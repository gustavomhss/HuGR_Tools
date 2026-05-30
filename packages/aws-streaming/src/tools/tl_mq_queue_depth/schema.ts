import { z } from "zod";

export const MqQueueDepthInput = z.object({
  broker_id: z.string().max(1024).describe("Amazon MQ broker ID to inspect queue depths"),
});

export type MqQueueDepthParams = z.infer<typeof MqQueueDepthInput>;
