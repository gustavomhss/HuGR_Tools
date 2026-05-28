import type { ToolModule } from "@hugr/kernel/tool";
import type { S3Client } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BucketCorsInput } from "./schema.js";
import { bucketCorsHandler } from "./handler.js";

export const tool: ToolModule<unknown, S3Client> = {
  name: meta.name,
  description: meta.description,
  schema: BucketCorsInput,
  handler: bucketCorsHandler as ToolModule<unknown, S3Client>["handler"],
};
