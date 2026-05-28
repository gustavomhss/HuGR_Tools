import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TpaDecommissionSafetyCheckInput } from "./schema.js";
import { tpaDecommissionSafetyCheckHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: TpaDecommissionSafetyCheckInput,
  handler: tpaDecommissionSafetyCheckHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};
