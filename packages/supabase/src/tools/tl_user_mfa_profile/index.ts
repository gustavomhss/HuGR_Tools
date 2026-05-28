import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { UserMfaProfileInput } from "./schema.js";
import { userMfaProfileHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: UserMfaProfileInput,
  handler: userMfaProfileHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};
