import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { KmsKeyPolicyAnalyzerInput } from "./schema.js";
import { kmsKeyPolicyAnalyzerHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsSecurityProvider> = {
  name: meta.name,
  description: meta.description,
  schema: KmsKeyPolicyAnalyzerInput,
  handler: kmsKeyPolicyAnalyzerHandler as ToolModule<unknown, AwsSecurityProvider>["handler"],
};
