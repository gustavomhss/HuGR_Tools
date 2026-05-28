import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { JwtSigningKeyAuditInput } from "./schema.js";
import { jwtSigningKeyAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: JwtSigningKeyAuditInput,
  handler: jwtSigningKeyAuditHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};
