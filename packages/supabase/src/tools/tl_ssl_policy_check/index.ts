import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SslPolicyCheckInput } from "./schema.js";
import { sslPolicyCheckHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SslPolicyCheckInput,
  handler: sslPolicyCheckHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};
