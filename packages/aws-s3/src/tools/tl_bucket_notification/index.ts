import type { ToolModule } from "@hugr/kernel/tool";
import type { S3Client } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BucketNotificationInput } from "./schema.js";
import { bucketNotificationHandler } from "./handler.js";

export const tool: ToolModule<unknown, S3Client> = {
  name: meta.name,
  description: meta.description,
  schema: BucketNotificationInput,
  handler: bucketNotificationHandler as ToolModule<unknown, S3Client>["handler"],
};
