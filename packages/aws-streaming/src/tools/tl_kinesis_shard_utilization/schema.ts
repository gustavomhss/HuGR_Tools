import { z } from "zod";

export const KinesisShardUtilizationInput = z.object({
  stream_name: z.string().max(256).describe("Kinesis stream name to inspect shard utilization"),
});

export type KinesisShardUtilizationParams = z.infer<typeof KinesisShardUtilizationInput>;
