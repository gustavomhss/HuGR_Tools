import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SchemaDeployGateInput } from "./schema.js";
import { schemaDeployGateHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SchemaDeployGateInput,
  handler: schemaDeployGateHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};
