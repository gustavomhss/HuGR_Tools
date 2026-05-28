import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { JitAccessLifecycleInput } from "./schema.js";
import { jitAccessLifecycleHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: JitAccessLifecycleInput,
  handler: jitAccessLifecycleHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};
