import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AdvisorBriefInput } from "./schema.js";
import { advisorBriefHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: AdvisorBriefInput,
  handler: advisorBriefHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};
