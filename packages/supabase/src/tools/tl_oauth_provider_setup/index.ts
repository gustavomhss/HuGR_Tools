import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { OauthProviderSetupInput } from "./schema.js";
import { oauthProviderSetupHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: OauthProviderSetupInput,
  handler: oauthProviderSetupHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};
