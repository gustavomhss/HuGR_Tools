import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCostProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SCPPolicyAuditInput } from "./schema.js";
import { scpPolicyAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCostProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SCPPolicyAuditInput,
  handler: scpPolicyAuditHandler as ToolModule<unknown, AwsCostProvider>["handler"],
};
