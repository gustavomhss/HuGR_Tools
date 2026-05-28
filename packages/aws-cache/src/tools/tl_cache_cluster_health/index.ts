import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCacheProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { CacheClusterHealthInput } from "./schema.js";
import { cacheClusterHealthHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCacheProvider> = {
  name: meta.name,
  description: meta.description,
  schema: CacheClusterHealthInput,
  handler: cacheClusterHealthHandler as ToolModule<unknown, AwsCacheProvider>["handler"],
};
