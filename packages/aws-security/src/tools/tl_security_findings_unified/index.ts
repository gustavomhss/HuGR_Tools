import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SecurityFindingsUnifiedInput } from "./schema.js";
import { securityFindingsUnifiedHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsSecurityProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SecurityFindingsUnifiedInput,
  handler: securityFindingsUnifiedHandler as ToolModule<unknown, AwsSecurityProvider>["handler"],
};
