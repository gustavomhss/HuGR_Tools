import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AsyncRunTrackerInput } from "./schema.js";
import { asyncRunTrackerHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: AsyncRunTrackerInput,
  handler: asyncRunTrackerHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};
