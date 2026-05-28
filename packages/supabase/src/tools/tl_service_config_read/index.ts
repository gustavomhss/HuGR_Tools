import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ServiceConfigReadInput } from "./schema.js";
import { serviceConfigReadHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ServiceConfigReadInput,
  handler: serviceConfigReadHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};
