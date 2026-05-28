import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SsoProviderStatusInput } from "./schema.js";
import { ssoProviderStatusHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SsoProviderStatusInput,
  handler: ssoProviderStatusHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};
