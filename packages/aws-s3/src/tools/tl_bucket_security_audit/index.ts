import type { ToolModule } from "@hugr/kernel/tool";
import type { S3Client } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BucketSecurityAuditInput } from "./schema.js";
import { bucketSecurityAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, S3Client> = {
  name: meta.name,
  description: meta.description,
  schema: BucketSecurityAuditInput,
  handler: bucketSecurityAuditHandler as ToolModule<unknown, S3Client>["handler"],
};
