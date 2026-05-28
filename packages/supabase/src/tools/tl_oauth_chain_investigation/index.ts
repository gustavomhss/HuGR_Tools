import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { OauthChainInvestigationInput } from "./schema.js";
import { oauthChainInvestigationHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: OauthChainInvestigationInput,
  handler: oauthChainInvestigationHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};
