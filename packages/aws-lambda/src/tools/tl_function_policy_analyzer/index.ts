import type { ToolModule } from "@hugr/kernel/tool";
import type { LambdaClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { FunctionPolicyAnalyzerInput } from "./schema.js";
import { functionPolicyAnalyzerHandler } from "./handler.js";

export const tool: ToolModule<unknown, LambdaClient> = {
  name: meta.name,
  description: meta.description,
  schema: FunctionPolicyAnalyzerInput,
  handler: functionPolicyAnalyzerHandler as ToolModule<unknown, LambdaClient>["handler"],
};
