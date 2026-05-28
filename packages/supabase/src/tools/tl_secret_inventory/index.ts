import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SecretInventoryInput } from "./schema.js";
import { secretInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SecretInventoryInput,
  handler: secretInventoryHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};
