import type { ToolModule } from "@hugr/kernel/tool";
import type { S3Provider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BucketReplicationInput } from "./schema.js";
import { bucketReplicationHandler } from "./handler.js";

export const tool: ToolModule<unknown, S3Provider> = {
  name: meta.name,
  description: meta.description,
  schema: BucketReplicationInput,
  handler: bucketReplicationHandler as ToolModule<unknown, S3Provider>["handler"],
};
