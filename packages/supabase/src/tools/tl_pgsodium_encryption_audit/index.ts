import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { PgsodiumEncryptionAuditInput } from "./schema.js";
import { pgsodiumEncryptionAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: PgsodiumEncryptionAuditInput,
  handler: pgsodiumEncryptionAuditHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};
