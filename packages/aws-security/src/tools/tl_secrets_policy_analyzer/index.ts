import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SecretsPolicyAnalyzerInput } from "./schema.js";
import { secretsPolicyAnalyzerHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsSecurityProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SecretsPolicyAnalyzerInput,
  handler: secretsPolicyAnalyzerHandler as ToolModule<unknown, AwsSecurityProvider>["handler"],
};
