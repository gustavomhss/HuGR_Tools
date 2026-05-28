import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { EdgeDeployReadinessInput } from "./schema.js";
import { edgeDeployReadinessHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: EdgeDeployReadinessInput,
  handler: edgeDeployReadinessHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};
