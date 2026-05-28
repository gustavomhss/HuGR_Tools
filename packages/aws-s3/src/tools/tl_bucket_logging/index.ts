import type { ToolModule } from "@hugr/kernel/tool";
import type { S3Client } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BucketLoggingInput } from "./schema.js";
import { bucketLoggingHandler } from "./handler.js";

export const tool: ToolModule<unknown, S3Client> = {
  name: meta.name,
  description: meta.description,
  schema: BucketLoggingInput,
  handler: bucketLoggingHandler as ToolModule<unknown, S3Client>["handler"],
};
