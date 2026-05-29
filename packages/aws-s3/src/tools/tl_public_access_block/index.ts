import type { ToolModule } from "@hugr/kernel/tool";
import type { S3Provider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { PublicAccessBlockInput } from "./schema.js";
import { publicAccessBlockHandler } from "./handler.js";

export const tool: ToolModule<unknown, S3Provider> = {
  name: meta.name,
  description: meta.description,
  schema: PublicAccessBlockInput,
  handler: publicAccessBlockHandler as ToolModule<unknown, S3Provider>["handler"],
};
