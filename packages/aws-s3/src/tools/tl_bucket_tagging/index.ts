import type { ToolModule } from "@hugr/kernel/tool";
import type { S3Client } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BucketTaggingInput } from "./schema.js";
import { bucketTaggingHandler } from "./handler.js";

export const tool: ToolModule<unknown, S3Client> = {
  name: meta.name,
  description: meta.description,
  schema: BucketTaggingInput,
  handler: bucketTaggingHandler as ToolModule<unknown, S3Client>["handler"],
};
