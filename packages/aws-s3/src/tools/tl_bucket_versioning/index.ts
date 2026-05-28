import type { ToolModule } from "@hugr/kernel/tool";
import type { S3Client } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BucketVersioningInput } from "./schema.js";
import { bucketVersioningHandler } from "./handler.js";

export const tool: ToolModule<unknown, S3Client> = {
  name: meta.name,
  description: meta.description,
  schema: BucketVersioningInput,
  handler: bucketVersioningHandler as ToolModule<unknown, S3Client>["handler"],
};
