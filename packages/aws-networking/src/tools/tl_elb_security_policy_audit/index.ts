import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ElbSecurityPolicyAuditInput } from "./schema.js";
import { elbSecurityPolicyAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsNetworkingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ElbSecurityPolicyAuditInput,
  handler: elbSecurityPolicyAuditHandler as ToolModule<unknown, AwsNetworkingProvider>["handler"],
};
