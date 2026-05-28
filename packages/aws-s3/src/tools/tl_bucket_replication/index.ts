import type { ToolModule } from "@hugr/kernel/tool";
import type { S3Client } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BucketReplicationInput } from "./schema.js";
import { bucketReplicationHandler } from "./handler.js";

export const tool: ToolModule<unknown, S3Client> = {
  name: meta.name,
  description: meta.description,
  schema: BucketReplicationInput,
  handler: bucketReplicationHandler as ToolModule<unknown, S3Client>["handler"],
};
