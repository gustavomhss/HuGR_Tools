import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { UserProfileLookupInput } from "./schema.js";
import { userProfileLookupHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: UserProfileLookupInput,
  handler: userProfileLookupHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};
