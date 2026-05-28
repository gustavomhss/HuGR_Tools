import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { PitrRestoreReadinessInput } from "./schema.js";
import { pitrRestoreReadinessHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: PitrRestoreReadinessInput,
  handler: pitrRestoreReadinessHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};
