import type { ToolModule } from "@hugr/kernel/tool";
import type { S3Client } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BucketEncryptionInput } from "./schema.js";
import { bucketEncryptionHandler } from "./handler.js";

export const tool: ToolModule<unknown, S3Client> = {
  name: meta.name,
  description: meta.description,
  schema: BucketEncryptionInput,
  handler: bucketEncryptionHandler as ToolModule<unknown, S3Client>["handler"],
};
