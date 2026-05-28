import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ProjectEndpointRoutingInput } from "./schema.js";
import { projectEndpointRoutingHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ProjectEndpointRoutingInput,
  handler: projectEndpointRoutingHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};
