import { z } from "zod";

export const KinesisStreamHealthInput = z.object({
  stream_name: z.string().max(256).optional().describe("Kinesis stream name. If omitted, lists all streams with summary health."),
});

export type KinesisStreamHealthParams = z.infer<typeof KinesisStreamHealthInput>;
