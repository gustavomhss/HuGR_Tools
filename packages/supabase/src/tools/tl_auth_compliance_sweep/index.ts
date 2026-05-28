import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AuthComplianceSweepInput } from "./schema.js";
import { authComplianceSweepHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: AuthComplianceSweepInput,
  handler: authComplianceSweepHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};
