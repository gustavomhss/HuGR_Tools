import type { ToolModule } from "@hugr/kernel/tool";
import type { S3Client } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BucketLifecycleInput } from "./schema.js";
import { bucketLifecycleHandler } from "./handler.js";

export const tool: ToolModule<unknown, S3Client> = {
  name: meta.name,
  description: meta.description,
  schema: BucketLifecycleInput,
  handler: bucketLifecycleHandler as ToolModule<unknown, S3Client>["handler"],
};
