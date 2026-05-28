import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCacheProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { CacheParameterAuditInput } from "./schema.js";
import { cacheParameterAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCacheProvider> = {
  name: meta.name,
  description: meta.description,
  schema: CacheParameterAuditInput,
  handler: cacheParameterAuditHandler as ToolModule<unknown, AwsCacheProvider>["handler"],
};
