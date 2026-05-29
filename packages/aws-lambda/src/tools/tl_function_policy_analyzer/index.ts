import type { ToolModule } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { FunctionPolicyAnalyzerInput } from "./schema.js";
import { functionPolicyAnalyzerHandler } from "./handler.js";

export const tool: ToolModule<unknown, LambdaProvider> = {
  name: meta.name,
  description: meta.description,
  schema: FunctionPolicyAnalyzerInput,
  handler: functionPolicyAnalyzerHandler as ToolModule<unknown, LambdaProvider>["handler"],
};
