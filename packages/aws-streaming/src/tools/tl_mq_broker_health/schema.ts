import { z } from "zod";

export const MqBrokerHealthInput = z.object({
  broker_id: z.string().max(1024).optional().describe("Amazon MQ broker ID. If omitted, lists all brokers with summary health."),
});

export type MqBrokerHealthParams = z.infer<typeof MqBrokerHealthInput>;
