import { z } from "zod";

export const KinesisConsumerStatusInput = z.object({
  stream_arn: z.string().max(1024).describe("Kinesis stream ARN to list enhanced fan-out consumers"),
});

export type KinesisConsumerStatusParams = z.infer<typeof KinesisConsumerStatusInput>;
