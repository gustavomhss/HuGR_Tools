import type { ToolModule } from "@hugr/kernel/tool";
import type { S3Client } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { PublicAccessBlockInput } from "./schema.js";
import { publicAccessBlockHandler } from "./handler.js";

export const tool: ToolModule<unknown, S3Client> = {
  name: meta.name,
  description: meta.description,
  schema: PublicAccessBlockInput,
  handler: publicAccessBlockHandler as ToolModule<unknown, S3Client>["handler"],
};
