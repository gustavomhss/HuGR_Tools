import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ProjectReadinessCheckInput } from "./schema.js";
import { projectReadinessCheckHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ProjectReadinessCheckInput,
  handler: projectReadinessCheckHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};
