import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCacheProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { CacheSecurityReviewInput } from "./schema.js";
import { cacheSecurityReviewHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCacheProvider> = {
  name: meta.name,
  description: meta.description,
  schema: CacheSecurityReviewInput,
  handler: cacheSecurityReviewHandler as ToolModule<unknown, AwsCacheProvider>["handler"],
};
