import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { EncryptionKeyAuditInput } from "./schema.js";
import { encryptionKeyAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsSecurityProvider> = {
  name: meta.name,
  description: meta.description,
  schema: EncryptionKeyAuditInput,
  handler: encryptionKeyAuditHandler as ToolModule<unknown, AwsSecurityProvider>["handler"],
};
