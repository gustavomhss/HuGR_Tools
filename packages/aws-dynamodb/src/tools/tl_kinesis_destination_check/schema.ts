import { z } from "zod";

export const KinesisDestinationCheckInput = z.object({
  table_name: z.string().describe("DynamoDB table name to check Kinesis stream destinations"),
});

export type KinesisDestinationCheckParams = z.infer<typeof KinesisDestinationCheckInput>;
