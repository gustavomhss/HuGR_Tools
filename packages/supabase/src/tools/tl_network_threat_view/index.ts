import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { NetworkThreatViewInput } from "./schema.js";
import { networkThreatViewHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: NetworkThreatViewInput,
  handler: networkThreatViewHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};
