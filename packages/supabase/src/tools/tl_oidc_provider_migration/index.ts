import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { OidcProviderMigrationInput } from "./schema.js";
import { oidcProviderMigrationHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: OidcProviderMigrationInput,
  handler: oidcProviderMigrationHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};
