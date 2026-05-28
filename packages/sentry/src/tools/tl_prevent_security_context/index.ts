import type { ToolModule } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { PreventSecurityContextInput } from "./schema.js";
import { preventSecurityContextHandler } from "./handler.js";

export const tool: ToolModule<unknown, SentryClient> = {
  name: meta.name,
  description: meta.description,
  schema: PreventSecurityContextInput,
  handler: preventSecurityContextHandler as ToolModule<unknown, SentryClient>["handler"],
};
