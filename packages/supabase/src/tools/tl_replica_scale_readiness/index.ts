import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ReplicaScaleReadinessInput } from "./schema.js";
import { replicaScaleReadinessHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ReplicaScaleReadinessInput,
  handler: replicaScaleReadinessHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};
