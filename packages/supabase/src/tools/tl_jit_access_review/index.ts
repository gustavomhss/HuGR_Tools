import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { JitAccessReviewInput } from "./schema.js";
import { jitAccessReviewHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: JitAccessReviewInput,
  handler: jitAccessReviewHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};
