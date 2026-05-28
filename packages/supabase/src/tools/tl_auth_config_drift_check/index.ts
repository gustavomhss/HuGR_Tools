import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AuthConfigDriftCheckInput } from "./schema.js";
import { authConfigDriftCheckHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: AuthConfigDriftCheckInput,
  handler: authConfigDriftCheckHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};
