import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsSecurityExtProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SSOPermissionSetAuditInput } from "./schema.js";
import { ssoPermissionSetAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsSecurityExtProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SSOPermissionSetAuditInput,
  handler: ssoPermissionSetAuditHandler as ToolModule<unknown, AwsSecurityExtProvider>["handler"],
};
