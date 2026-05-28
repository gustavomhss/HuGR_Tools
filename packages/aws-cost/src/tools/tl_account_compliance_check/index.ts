import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCostProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AccountComplianceCheckInput } from "./schema.js";
import { accountComplianceCheckHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCostProvider> = {
  name: meta.name,
  description: meta.description,
  schema: AccountComplianceCheckInput,
  handler: accountComplianceCheckHandler as ToolModule<unknown, AwsCostProvider>["handler"],
};
