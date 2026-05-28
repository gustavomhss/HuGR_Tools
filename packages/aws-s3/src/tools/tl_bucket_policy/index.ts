import type { ToolModule } from "@hugr/kernel/tool";
import type { S3Client } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BucketPolicyInput } from "./schema.js";
import { bucketPolicyHandler } from "./handler.js";

export const tool: ToolModule<unknown, S3Client> = {
  name: meta.name,
  description: meta.description,
  schema: BucketPolicyInput,
  handler: bucketPolicyHandler as ToolModule<unknown, S3Client>["handler"],
};
